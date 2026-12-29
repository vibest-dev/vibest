import { GuidedError } from "@vibest/schema/error"
import type { Declared } from "@vibest/schema/event"
import type { ProjectId, SessionId } from "@vibest/schema/id"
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
  | {
      readonly _tag: "Cli"
      readonly projectId?: string
      readonly directory?: string
      readonly declared?: Declared
    }
  | { readonly _tag: "Tcp"; readonly projectId?: string }
  | {
      readonly _tag: "Session"
      readonly sessionId: SessionId
      readonly projectId: ProjectId
    }
  | {
      readonly _tag: "Remote"
      readonly remoteId: string
      readonly projectId?: string
      readonly sessionId?: string
      readonly declared?: Declared
    }

export class Caller extends Context.Service<Caller, CallerIdentity>()("@vibest/protocol/Caller") {}

type CallerOf<Tag extends CallerIdentity["_tag"]> = Extract<CallerIdentity, { readonly _tag: Tag }>

export class AgentCaller extends Context.Service<AgentCaller, CallerOf<"Session">>()("@vibest/protocol/AgentCaller") {}

export class AgentMiddleware extends HttpApiMiddleware.Service<
  AgentMiddleware,
  { requires: Caller; provides: AgentCaller }
>()("@vibest/protocol/AgentMiddleware", { error: [Forbidden] }) {}

export class ProtocolMiddleware extends HttpApiMiddleware.Service<ProtocolMiddleware>()(
  "@vibest/protocol/ProtocolMiddleware",
  {
    error: [ProtocolRejected],
  },
) {}

export class CallerMiddleware extends HttpApiMiddleware.Service<CallerMiddleware, { provides: Caller }>()(
  "@vibest/protocol/CallerMiddleware",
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
  () => ({
    action: "Run vibest ls --stopped and use a listed session id; for another computer add --environment <name>.",
  }),
) {}

export class StableCallerMiddleware extends HttpApiMiddleware.Service<StableCallerMiddleware, { provides: Caller }>()(
  "@vibest/protocol/StableCallerMiddleware",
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
  "@vibest/protocol/StableSchemaErrorMiddleware",
  {
    error: [InvalidRequestError],
  },
) {}

export class RemoteCallsMiddleware extends HttpApiMiddleware.Service<RemoteCallsMiddleware>()(
  "@vibest/protocol/RemoteCallsMiddleware",
  {
    error: [InvalidCaller, ProtocolRejected],
  },
) {}

export class AdmissionMiddleware extends HttpApiMiddleware.Service<AdmissionMiddleware>()(
  "@vibest/protocol/AdmissionMiddleware",
  {
    error: [ServerStopping],
  },
) {}

export class DefectMiddleware extends HttpApiMiddleware.Service<DefectMiddleware>()(
  "@vibest/protocol/DefectMiddleware",
  {
    error: [Unknown, EndpointNotFound, UnsupportedMediaType],
  },
) {}

export class SchemaErrorMiddleware extends HttpApiMiddleware.Service<SchemaErrorMiddleware>()(
  "@vibest/protocol/SchemaErrorMiddleware",
  {
    error: [InvalidRequest],
  },
) {}
