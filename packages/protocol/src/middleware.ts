import { GuidedError } from "@vibest/schema/error"
import type { Declared } from "@vibest/schema/event"
import { SessionNotFound } from "@vibest/schema/session"
import { Context, Schema } from "effect"
import { HttpApiMiddleware } from "effect/http-api"

import {
  EndpointNotFound,
  ServerStopping,
  Forbidden,
  InvalidCaller,
  InvalidRequest,
  ProtocolRejected,
  Unknown,
  UnsupportedMediaType,
} from "./errors.ts"

export type CallerIdentity =
  | { readonly _tag: "Cli"; readonly projectId?: string; readonly declared?: Declared }
  | { readonly _tag: "Tcp"; readonly projectId?: string }
  | {
      readonly _tag: "Session"
      readonly sessionId: string
      readonly projectId: string
    }
  | {
      readonly _tag: "Remote"
      readonly remoteId: string
      readonly projectId?: string
      readonly sessionId?: string
      readonly declared?: Declared
    }

export class Caller extends Context.Service<Caller, CallerIdentity>()("vibest/Caller") {}

type CallerOf<Tag extends CallerIdentity["_tag"]> = Extract<CallerIdentity, { readonly _tag: Tag }>

export class UserCaller extends Context.Service<UserCaller, CallerOf<"Cli" | "Tcp" | "Remote">>()(
  "vibest/UserCaller",
) {}

export class AgentCaller extends Context.Service<AgentCaller, CallerOf<"Session">>()("vibest/AgentCaller") {}

export class UserMiddleware extends HttpApiMiddleware.Service<
  UserMiddleware,
  { requires: Caller; provides: UserCaller }
>()("vibest/UserMiddleware", { error: [Forbidden] }) {}

export class AgentMiddleware extends HttpApiMiddleware.Service<
  AgentMiddleware,
  { requires: Caller; provides: AgentCaller }
>()("vibest/AgentMiddleware", { error: [Forbidden] }) {}

export class ProtocolMiddleware extends HttpApiMiddleware.Service<ProtocolMiddleware>()("vibest/ProtocolMiddleware", {
  error: [ProtocolRejected],
}) {}

export class CallerMiddleware extends HttpApiMiddleware.Service<CallerMiddleware, { provides: Caller }>()(
  "vibest/CallerMiddleware",
  {
    error: [InvalidCaller, Forbidden, SessionNotFound],
  },
) {}

export class NoSuchSession extends GuidedError<NoSuchSession>()(
  "NoSuchSession",
  {
    id: Schema.String,
    message: Schema.String,
  },
  404,
  () => ({ action: "Run `vibest ls --stopped` and use a listed session id." }),
) {}

export class StableCallerMiddleware extends HttpApiMiddleware.Service<StableCallerMiddleware, { provides: Caller }>()(
  "vibest/StableCallerMiddleware",
  {
    error: [InvalidCaller, Forbidden, NoSuchSession],
  },
) {}

export class InvalidRequestError extends GuidedError<InvalidRequestError>()(
  "InvalidRequestError",
  {
    message: Schema.String,
    kind: Schema.optional(Schema.String),
    field: Schema.optional(Schema.String),
  },
  400,
  () => ({ action: "Fix the request as the message says and send it again; nothing was done." }),
) {}

export class StableSchemaErrorMiddleware extends HttpApiMiddleware.Service<StableSchemaErrorMiddleware>()(
  "vibest/StableSchemaErrorMiddleware",
  {
    error: [InvalidRequestError],
  },
) {}

export class RemoteCallsMiddleware extends HttpApiMiddleware.Service<RemoteCallsMiddleware>()(
  "vibest/RemoteCallsMiddleware",
  {
    error: [InvalidCaller, ProtocolRejected],
  },
) {}

export class AdmissionMiddleware extends HttpApiMiddleware.Service<AdmissionMiddleware>()(
  "vibest/AdmissionMiddleware",
  {
    error: [ServerStopping],
  },
) {}

export class DefectMiddleware extends HttpApiMiddleware.Service<DefectMiddleware>()("vibest/DefectMiddleware", {
  error: [Unknown, EndpointNotFound, UnsupportedMediaType],
}) {}

export class SchemaErrorMiddleware extends HttpApiMiddleware.Service<SchemaErrorMiddleware>()(
  "vibest/SchemaErrorMiddleware",
  {
    error: [InvalidRequest],
  },
) {}
