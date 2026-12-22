import { Schema } from "effect"

import { GuidedError } from "./guided-error.ts"

export const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

export class InvalidRequest extends GuidedError<InvalidRequest>()(
  "InvalidRequest",
  {
    message: Schema.String,
    kind: Schema.optional(Schema.String),
    field: Schema.optional(Schema.String),
  },
  400,
  (e) => ({
    action:
      e.field === undefined
        ? "Fix the request as the message says and send it again; nothing was done."
        : `Fix ${e.field} as the message says and send the call again; nothing was done.`,
  }),
) {}

export class Forbidden extends GuidedError<Forbidden>()(
  "Forbidden",
  {
    method: Schema.String,
    message: Schema.String,
  },
  403,
  (e) => ({
    action:
      e.actionBy === "user"
        ? `Ask the user to run it; ${e.method} refused the call and nothing was done.`
        : `Change the call as the message says; ${e.method} refuses it as sent and nothing was done.`,
  }),
) {}

export class EventDeliveryFailed extends GuidedError<EventDeliveryFailed>()(
  "EventDeliveryFailed",
  { reason: Schema.Literals(["lagged", "unreadable"]), message: Schema.String },
  503,
  () => ({
    action: "Subscribe again and read the lists again after server.connected; events after the failure were not sent.",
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

export { ActionBy, GuidedError } from "./guided-error.ts"
