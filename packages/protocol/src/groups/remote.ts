import { NoCommit, NoProject, OutboxItem, PromptTooLarge } from "@vibest/schema/machine"
import { PluginsNotActive, SessionRefused } from "@vibest/schema/plugin"
import {
  ExecutionAllocationFailed,
  AmbiguousSession,
  HarnessUnavailable,
  NoCallingSession,
  NoHarnessChosen,
  NoRuntime,
  SessionNotFound,
  RuntimeIncompatible,
  RuntimeUnreachable,
  AgentNotFound,
} from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { AdmissionMiddleware, CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { RemoteHelloSuccess, RemoteRun, RunSuccess } from "../payloads.ts"

export const RemoteEdge = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  machineId: Schema.optional(Schema.String),
  incoming: Schema.optional(Schema.Boolean),
})

export type RemoteEdge = typeof RemoteEdge.Type

const RemoteEdges = Schema.Array(RemoteEdge)

const endpoints = HttpApiGroup.make("server.remote").add(
  HttpApiEndpoint.post("remote.hello", "/api/remote/hello", {
    payload: Schema.Struct({ machineId: Schema.String, name: Schema.String, callsMe: Schema.String }),
    success: RemoteHelloSuccess,
    error: [Forbidden],
  }).pipe(described("Handshake remote vibestd", "remote", { here: "link" })),
  HttpApiEndpoint.post("remote.run", "/api/remote/run", {
    payload: RemoteRun,
    success: RunSuccess,
    error: [
      Forbidden,
      NoProject,
      NoCommit,
      PromptTooLarge,
      NoRuntime,
      ExecutionAllocationFailed,
      HarnessUnavailable,
      NoHarnessChosen,
      NoCallingSession,
      SessionRefused,
      PluginsNotActive,
      AgentNotFound,
      RuntimeUnreachable,
      RuntimeIncompatible,
    ],
  })
    .middleware(AdmissionMiddleware)
    .pipe(
      described("Start a session here for the calling machine; answers with its id here", "remote", { here: "link" }),
    ),
  HttpApiEndpoint.get("remote.outbox", "/api/remote/outbox", {
    success: HttpApiSchema.StreamSse({ data: OutboxItem, keepAlive: "15 seconds" }),
    error: [Forbidden],
  }).pipe(described("Stream remote outbox", "remote", { here: "link" })),
  HttpApiEndpoint.post("remote.ack", "/api/remote/ack", {
    payload: Schema.Struct({ itemIds: Schema.Array(Schema.String) }),
    success: HttpApiSchema.NoContent,
    error: [Forbidden],
  }).pipe(described("Acknowledge remote outbox items", "remote", { here: "link" })),
  HttpApiEndpoint.post("remote.link", "/api/remote/link", {
    payload: Schema.Struct({ edges: RemoteEdges }),
    success: Schema.Struct({ edges: RemoteEdges }),
    error: [Forbidden, SessionNotFound, AmbiguousSession],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Link remote sessions", "remote", { here: "link" })),
  HttpApiEndpoint.post("remote.unlink", "/api/remote/unlink", {
    payload: Schema.Struct({ edges: RemoteEdges }),
    success: Schema.Struct({ edges: RemoteEdges }),
    error: [Forbidden, SessionNotFound, AmbiguousSession],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Unlink remote sessions", "remote", { here: "link" })),
)

export type RemoteEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const RemoteGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "remote",
      description: "Calls between vibestd instances on different machines; not for agents or the CLI",
    }),
  )
