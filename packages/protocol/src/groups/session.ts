import { ArchiveOutcome } from "@vibest/schema/archive"
import { MachineName } from "@vibest/schema/id"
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

import { cli, MACHINE_HELP, SESSION_ID_HELP, TEXT_HELP } from "../cli.ts"
import { Forbidden, InvalidCaller } from "../errors.ts"
import { AdmissionMiddleware, CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import {
  AttachPayload,
  AttachSuccess,
  ClaimPayload,
  ClaimSuccess,
  LaunchPayload,
  LaunchSuccess,
  SendBody,
  SpawnPayload,
  SpawnSuccess,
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

export const SessionGroup = HttpApiGroup.make("server.session")
  .add(
    HttpApiEndpoint.get("session.list", "/api/session", {
      query: Schema.Struct({
        stopped: Schema.optional(BooleanFromQuery),
        all: Schema.optional(BooleanFromQuery),
      }),
      success: Schema.Struct({ sessions: Schema.Array(SessionInfo), machines: Schema.Array(ListedMachine) }),
      error: [Forbidden],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "session.list",
        summary: "List sessions that have not exited, as JSON",
        override: cli({
          command: "ls",
          about:
            "Sessions that have not exited, as JSON: each task, cut to 500 characters, its status, and its latest result. vibest result has the full task",
          fields: { stopped: { name: "all", short: "a", help: "Include exited sessions" } },
          hide: ["all"],
          output: "titled",
        }),
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("session.get", "/api/session/:id", {
      params: Schema.Struct({ id: Schema.String }),
      query: Schema.Struct({ machine: Schema.optional(MachineName) }),
      success: SessionStatusInfo,
      error: [Forbidden, NoSuchSession, AmbiguousSession, ...LINE_ERRORS],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "session.get",
        summary: "A session and its latest reply, as JSON",
        override: cli({
          command: "result",
          about:
            "A session, as JSON. For an id that exists the object is always returned; reply is null until the first result. Test reply, not the object",
          args: ["id"],
          fields: { id: SESSION_ID_HELP, machine: MACHINE_HELP },
          output: "titled",
        }),
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("session.peek", "/api/session/:id/peek", {
      params: Schema.Struct({ id: Schema.String }),
      query: Schema.Struct({
        machine: Schema.optional(MachineName),
        lines: Schema.optional(IntFromQuery),
      }),
      success: Schema.Struct({
        text: Schema.String,
        terminal: Schema.optional(Terminal),
        view: Schema.optional(Schema.String),
      }),
      error: [Forbidden, NoSuchSession, AmbiguousSession, NoRuntime, RuntimeUnreachable, ...LINE_ERRORS],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "session.peek",
        summary: "Print the last lines of a session's terminal",
        override: cli({
          command: "peek",
          about:
            "Print the last lines of a session's terminal, as plain text, read now. Look here when a result says the execution ended without a reply or did not start. Not the entry session",
          args: ["id"],
          fields: {
            id: SESSION_ID_HELP,
            machine: MACHINE_HELP,
            lines: { short: "n", help: "How many of the last lines to print, at most 500. Default 30" },
          },
          output: "terminal",
        }),
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("session.spawn", "/api/session/spawn", {
      payload: SpawnPayload,
      success: SpawnSuccess,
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
      .annotateMerge(OpenApi.annotations({ identifier: "session.spawn", summary: "Spawn session" })),
  )
  .add(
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
      .annotateMerge(OpenApi.annotations({ identifier: "session.launch", summary: "Launch entry session" })),
  )
  .add(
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
      .annotateMerge(OpenApi.annotations({ identifier: "session.attach", summary: "Attach to entry session" })),
  )
  .add(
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
      .annotateMerge(OpenApi.annotations({ identifier: "session.claim", summary: "Claim entry session" })),
  )
  .add(
    HttpApiEndpoint.post("session.send", "/api/session/:id/send", {
      params: Schema.Struct({ id: Schema.String }),
      payload: SendBody,
      success: SessionRef,
      error: [...PROCESS_ERRORS],
    })
      .middleware(AdmissionMiddleware)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "session.send",
          summary: "Queue a message for a session",
          override: cli({
            command: "send",
            about:
              "Queue a message for a session and print at once. It is delivered when the session is idle, and does not interrupt a running execution unless --steer is given. For a resumable session started with vibest run, sending after its pane closes or its harness exits reopens the conversation in a new pane",
            args: ["id", "message"],
            fields: {
              id: SESSION_ID_HELP,
              machine: MACHINE_HELP,
              message: { help: TEXT_HELP, stdin: true },
              steer:
                "Interrupt the running execution, as vibest interrupt does; the message is then delivered in queue order, usually together with the messages already queued. On an idle session it is a plain send. Needs the right to interrupt that session",
            },
            hide: ["from"],
          }),
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("session.interrupt", "/api/session/:id/interrupt", {
      params: Schema.Struct({ id: Schema.String }),
      query: Schema.Struct({ machine: Schema.optional(MachineName) }),
      success: Schema.Struct({ ...SessionRef.fields, message: Schema.String }),
      error: [...PROCESS_ERRORS],
    })
      .middleware(AdmissionMiddleware)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "session.interrupt",
          summary: "Stop a session's running execution",
          override: cli({
            command: "interrupt",
            about:
              "Stop a session's running execution. The session stays, and that execution sends no reply. Not the entry session: end that one in its terminal",
            args: ["id"],
            fields: { id: SESSION_ID_HELP, machine: MACHINE_HELP },
          }),
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("session.stop", "/api/session/:id/stop", {
      params: Schema.Struct({ id: Schema.String }),
      query: Schema.Struct({ machine: Schema.optional(MachineName) }),
      success: Schema.Struct({ ...SessionRef.fields, message: Schema.String }),
      error: [...PROCESS_ERRORS],
    })
      .middleware(AdmissionMiddleware)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "session.stop",
          summary: "End a session process; the next send resumes it",
          override: cli({
            command: "stop",
            about: "End the session process and keep the session; the next vibest send resumes it",
            args: ["id"],
            fields: { id: SESSION_ID_HELP, machine: MACHINE_HELP },
          }),
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("session.archive", "/api/session/:id/archive", {
      params: Schema.Struct({ id: Schema.String }),
      payload: Schema.Struct({
        machine: Schema.optional(MachineName),
        keepWorktree: Schema.optional(Schema.Boolean),
      }),
      success: Schema.NullOr(ArchiveOutcome),
      error: [...PROCESS_ERRORS],
    })
      .middleware(AdmissionMiddleware)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "session.archive",
          summary: "End a session for good and remove its clean worktree",
          override: cli({
            command: "archive",
            about:
              "End a session for good. Closes its terminal and removes a clean worktree. Keeps the record, its messages, replies and branch. Not the entry session: end that one in its terminal",
            args: ["id"],
            fields: {
              id: SESSION_ID_HELP,
              machine: MACHINE_HELP,
              keepWorktree: "End the session and keep its worktree",
            },
          }),
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("session.link", "/api/session/link", {
      payload: Schema.Struct({ spec: EdgeSpec }),
      success: Schema.Struct({ edges: Schema.Array(SessionEdge) }),
      error: [Forbidden, NoSuchSession, AmbiguousSession, ...LINE_ERRORS],
    })
      .middleware(AdmissionMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "session.link", summary: "Link sessions" })),
  )
  .add(
    HttpApiEndpoint.post("session.unlink", "/api/session/unlink", {
      payload: Schema.Struct({ spec: EdgeSpec }),
      success: Schema.Struct({ edges: Schema.Array(SessionEdge) }),
      error: [Forbidden, NoSuchSession, AmbiguousSession, ...LINE_ERRORS],
    })
      .middleware(AdmissionMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "session.unlink", summary: "Unlink sessions" })),
  )
  .add(
    HttpApiEndpoint.post("session.seen", "/api/session/:id/seen", {
      params: Schema.Struct({ id: Schema.String }),
      payload: Schema.Struct({ finished: Schema.Number }),
      success: HttpApiSchema.NoContent,
      error: [Forbidden, NoSuchSession, RuntimeUnreachable],
    })
      .middleware(UserMiddleware)
      .middleware(AdmissionMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "session.seen", summary: "Mark session seen" })),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "session" }))
