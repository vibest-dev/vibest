import { GuidedError } from "@vibest/schema/error"
import { Schema } from "effect"

import { MISMATCH_ACTION, mismatchAction } from "./protocol.ts"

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
    generation: Schema.optional(Schema.Number),
    callerGeneration: Schema.optional(Schema.NullOr(Schema.String)),
  },
  409,
  (e) => {
    const command =
      e.generation === undefined
        ? mismatchAction(e.callerProtocol === null ? undefined : Number(e.callerProtocol), e.protocol)
        : `\`${MISMATCH_ACTION}\``

    return {
      action: `Run ${command}, which restarts vibestd and the agents on one version; ${e.method} was not run.`,
    }
  },
) {}

export {
  EndpointNotFound,
  EventDeliveryFailed,
  Forbidden,
  InvalidRequest,
  Unknown,
  UnsupportedMediaType,
} from "@vibest/schema/error"

export class Unauthorized extends GuidedError<Unauthorized>()("Unauthorized", { message: Schema.String }, 401, () => ({
  action:
    "On the TCP listener, send authorization Bearer with the http.token from vibestd.json (127.0.0.1 only) or a device's token; the Unix socket takes no authorization. Read vibestd.json again after vibestd restarts; sign a removed device in again.",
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
