import { Environment, NoCommit, NoProject, OutboxAck, OutboxItem, PromptTooLarge } from "@vibest/schema/environment"
import { PluginsNotActive, SessionRefused } from "@vibest/schema/plugin"
import {
  ExecutionAllocationFailed,
  RequestConflict,
  AmbiguousSession,
  HarnessUnavailable,
  NoCallingSession,
  NoHarnessChosen,
  NoRuntime,
  SessionNotFound,
  RuntimeIncompatible,
  RuntimeUnreachable,
  AgentNotFound,
  Session,
} from "@vibest/schema/session"
import { RemoteRunInput } from "@vibest/schema/session-event"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { AdmissionMiddleware, CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const endpoints = HttpApiGroup.make("server.remote").add(
  HttpApiEndpoint.post("remote.hello", "/api/remote/hello", {
    payload: Environment.HelloInput,
    success: Environment.Report,
    error: [Forbidden],
  }).pipe(described("Handshake remote vibestd", "remote", { here: "link" })),
  HttpApiEndpoint.post("remote.run", "/api/remote/run", {
    payload: RemoteRunInput,
    success: Session.Ack,
    error: [
      Forbidden,
      NoProject,
      NoCommit,
      PromptTooLarge,
      NoRuntime,
      ExecutionAllocationFailed,
      RequestConflict,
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
      described("Start a session here for the calling environment; answers with its id here", "remote", {
        here: "link",
      }),
    ),
  HttpApiEndpoint.get("remote.outbox", "/api/remote/outbox", {
    success: HttpApiSchema.StreamSse({ data: OutboxItem, keepAlive: "15 seconds" }),
    error: [Forbidden],
  }).pipe(described("Stream remote outbox", "remote", { here: "link" })),
  HttpApiEndpoint.post("remote.ack", "/api/remote/ack", {
    payload: OutboxAck,
    success: HttpApiSchema.NoContent,
    error: [Forbidden],
  }).pipe(described("Acknowledge remote outbox items", "remote", { here: "link" })),
  HttpApiEndpoint.post("remote.link", "/api/remote/link", {
    payload: Session.Edges,
    success: Session.Edges,
    error: [Forbidden, SessionNotFound, AmbiguousSession],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Link remote sessions", "remote", { here: "link" })),
  HttpApiEndpoint.post("remote.unlink", "/api/remote/unlink", {
    payload: Session.Edges,
    success: Session.Edges,
    error: [Forbidden, SessionNotFound, AmbiguousSession],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Unlink remote sessions", "remote", { here: "link" })),
)

export type RemoteEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const RemoteGroup = endpoints
  .annotate(HttpApi.PayloadParseOptions, { onExcessProperty: "error" })
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "remote",
      description: "Calls between vibestd instances on different environments; not for agents or the CLI",
    }),
  )
