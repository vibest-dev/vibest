import { ArchiveOutcome } from "@vibest/schema/archive"
import { Issue } from "@vibest/schema/issue"
import {
  ListedMachine,
  MachineFailed,
  MachineIncompatible,
  MachineUnavailable,
  NoCommit,
  NoProject,
  PromptTooLarge,
  UnknownMachine,
} from "@vibest/schema/machine"
import { PluginsNotActive, SessionRefused } from "@vibest/schema/plugin"
import { NoSuchProject } from "@vibest/schema/project"
import {
  AllocationFailed,
  AmbiguousSession,
  HandoffRefused,
  HarnessUnavailable,
  LaunchFailed,
  NoCallingSession,
  NoHarnessChosen,
  NoRuntime,
  NoSuchSession,
  NotInRepository,
  RuntimeIncompatible,
  RuntimeUnreachable,
  SessionBusy,
  UnknownAgent,
} from "@vibest/schema/session"
import { SessionRef, Terminal } from "@vibest/schema/terminal"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden, InvalidCaller } from "../errors.ts"
import { AdmissionMiddleware, CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import {
  AttachPayload,
  AttachSuccess,
  ClaimPayload,
  ClaimSuccess,
  HandoffPayload,
  HandoffSuccess,
  LaunchPayload,
  LaunchSuccess,
  SendBody,
  RunPayload,
  RunSuccess,
} from "../payloads.ts"
import { BooleanFromQuery, EdgeSpec, IntFromQuery, SessionEdge, SessionInfo, SessionStatusInfo } from "../schemas.ts"

const LINE_ERRORS = [UnknownMachine, MachineUnavailable, MachineIncompatible] as const

const PROCESS_ERRORS = [
  Forbidden,
  NoSuchSession,
  AmbiguousSession,
  SessionBusy,
  RuntimeUnreachable,
  NoRuntime,
  ...LINE_ERRORS,
] as const

const endpoints = HttpApiGroup.make("server.session").add(
  HttpApiEndpoint.get("session.list", "/api/session", {
    query: Schema.Struct({
      stopped: Schema.optional(BooleanFromQuery),
      all: Schema.optional(BooleanFromQuery),
      issue: Schema.optional(Schema.String),
    }),
    success: Schema.Struct({ sessions: Schema.Array(SessionInfo), machines: Schema.Array(ListedMachine) }),
    error: [Forbidden, Issue.NoSuchIssue, Issue.AmbiguousIssue],
  }).pipe(described("List sessions", ["agent", "remote"], { codemode: "default" })),
  HttpApiEndpoint.get("session.get", "/api/session/:id", {
    params: Schema.Struct({ id: Schema.String }),
    success: SessionStatusInfo,
    error: [Forbidden, NoSuchSession, AmbiguousSession, ...LINE_ERRORS],
  }).pipe(described("Get session", ["agent", "remote"], { codemode: "default" })),
  HttpApiEndpoint.get("session.peek", "/api/session/:id/peek", {
    params: Schema.Struct({ id: Schema.String }),
    query: Schema.Struct({ lines: Schema.optional(IntFromQuery) }),
    success: Schema.Struct({
      text: Schema.String,
      terminal: Schema.optional(Terminal),
      view: Schema.optional(Schema.String),
    }),
    error: [Forbidden, NoSuchSession, AmbiguousSession, NoRuntime, RuntimeUnreachable, ...LINE_ERRORS],
  }).pipe(described("Peek session terminal", ["owner", "remote"], { codemode: "default" })),
  HttpApiEndpoint.post("session.run", "/api/session/run", {
    payload: RunPayload,
    success: RunSuccess,
    error: [
      InvalidCaller,
      Forbidden,
      MachineFailed,
      UnknownMachine,
      MachineUnavailable,
      MachineIncompatible,
      NoProject,
      NoCommit,
      PromptTooLarge,
      AllocationFailed,
      HarnessUnavailable,
      NotInRepository,
      NoCallingSession,
      NoHarnessChosen,
      NoRuntime,
      SessionRefused,
      PluginsNotActive,
      UnknownAgent,
      NoSuchSession,
      AmbiguousSession,
      RuntimeUnreachable,
      RuntimeIncompatible,
      Issue.NoSuchIssue,
      Issue.AmbiguousIssue,
    ],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Run session", "agent")),
  HttpApiEndpoint.post("session.launch", "/api/session/launch", {
    payload: LaunchPayload,
    success: LaunchSuccess,
    error: [
      InvalidCaller,
      Forbidden,
      NotInRepository,
      NoSuchProject,
      NoSuchSession,
      LaunchFailed,
      NoRuntime,
      SessionRefused,
      PluginsNotActive,
      UnknownAgent,
      ...LINE_ERRORS,
    ],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Launch entry session", ["user", "remote"])),
  HttpApiEndpoint.post("session.attach", "/api/session/attach", {
    payload: AttachPayload,
    success: AttachSuccess,
    error: [
      InvalidCaller,
      Forbidden,
      NotInRepository,
      NoSuchSession,
      LaunchFailed,
      UnknownAgent,
      RuntimeUnreachable,
      RuntimeIncompatible,
    ],
  })
    .middleware(UserMiddleware)
    .pipe(described("Attach to entry session", "cli")),
  HttpApiEndpoint.post("session.claim", "/api/session/claim", {
    payload: ClaimPayload,
    success: ClaimSuccess,
    error: [
      InvalidCaller,
      Forbidden,
      NotInRepository,
      NoSuchSession,
      NoHarnessChosen,
      SessionRefused,
      PluginsNotActive,
      RuntimeUnreachable,
      RuntimeIncompatible,
      HarnessUnavailable,
      NoRuntime,
      LaunchFailed,
      UnknownAgent,
    ],
  })
    .middleware(UserMiddleware)
    .middleware(AdmissionMiddleware)
    .pipe(described("Claim entry session", "cli")),
  HttpApiEndpoint.post("session.send", "/api/session/:id/send", {
    params: Schema.Struct({ id: Schema.String }),
    payload: SendBody,
    success: SessionRef,
    error: [...PROCESS_ERRORS],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Send message to session", ["owner", "session", "remote"])),
  HttpApiEndpoint.post("session.interrupt", "/api/session/:id/interrupt", {
    params: Schema.Struct({ id: Schema.String }),
    success: Schema.Struct({ ...SessionRef.fields, message: Schema.String }),
    error: [...PROCESS_ERRORS],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Interrupt session", ["owner", "remote"])),
  HttpApiEndpoint.post("session.stop", "/api/session/:id/stop", {
    params: Schema.Struct({ id: Schema.String }),
    success: Schema.Struct({ ...SessionRef.fields, message: Schema.String }),
    error: [...PROCESS_ERRORS],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Stop session process", ["owner", "remote"])),
  HttpApiEndpoint.post("session.handoff", "/api/session/:id/handoff", {
    params: Schema.Struct({ id: Schema.String }),
    payload: HandoffPayload,
    success: HandoffSuccess,
    error: [
      ...PROCESS_ERRORS,
      AllocationFailed,
      HandoffRefused,
      HarnessUnavailable,
      NoHarnessChosen,
      SessionRefused,
      PluginsNotActive,
      LaunchFailed,
    ],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Hand a session over to another carrier", "owner")),
  HttpApiEndpoint.post("session.archive", "/api/session/:id/archive", {
    params: Schema.Struct({ id: Schema.String }),
    payload: Schema.Struct({ keepWorktree: Schema.optional(Schema.Boolean) }),
    success: Schema.NullOr(ArchiveOutcome),
    error: [...PROCESS_ERRORS],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Archive session", ["owner", "remote"])),
  HttpApiEndpoint.post("session.link", "/api/session/link", {
    payload: Schema.Struct({ spec: EdgeSpec }),
    success: Schema.Struct({ edges: Schema.Array(SessionEdge) }),
    error: [Forbidden, NoSuchSession, AmbiguousSession, ...LINE_ERRORS],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Link sessions", "agent")),
  HttpApiEndpoint.post("session.unlink", "/api/session/unlink", {
    payload: Schema.Struct({ spec: EdgeSpec }),
    success: Schema.Struct({ edges: Schema.Array(SessionEdge) }),
    error: [Forbidden, NoSuchSession, AmbiguousSession, ...LINE_ERRORS],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Unlink sessions", "agent")),
  HttpApiEndpoint.post("session.seen", "/api/session/:id/seen", {
    params: Schema.Struct({ id: Schema.String }),
    payload: Schema.Struct({ finished: Schema.Number }),
    success: HttpApiSchema.NoContent,
    error: [Forbidden, NoSuchSession, RuntimeUnreachable],
  })
    .middleware(UserMiddleware)
    .middleware(AdmissionMiddleware)
    .pipe(described("Mark session seen", "user")),
)

export type SessionEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const SessionGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "session" }))
