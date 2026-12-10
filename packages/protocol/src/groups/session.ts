import { ArchiveOutcome } from "@vibest/schema/archive"
import { Entry } from "@vibest/schema/entry"
import { Event } from "@vibest/schema/event"
import { Issue } from "@vibest/schema/issue"
import {
  Machine,
  MachineFailed,
  MachineIncompatible,
  MachineNote,
  MachineUnavailable,
  NoCommit,
  NoProject,
  PromptTooLarge,
  MachineNotFound,
} from "@vibest/schema/machine"
import { PluginsNotActive, SessionRefused } from "@vibest/schema/plugin"
import { ProjectNotFound } from "@vibest/schema/project"
import {
  ExecutionAllocationFailed,
  AmbiguousSession,
  HandoffRefused,
  HarnessUnavailable,
  SessionLaunchFailed,
  NoCallingSession,
  NoHarnessChosen,
  NoRuntime,
  SessionNotFound,
  NotInRepository,
  RuntimeIncompatible,
  RuntimeUnreachable,
  SessionBusy,
  AgentNotFound,
  Session,
} from "@vibest/schema/session"
import { SessionRef, Terminal } from "@vibest/schema/terminal"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { SESSION_ID_HELP, TEXT_HELP } from "../cli.ts"
import { described } from "../endpoint.ts"
import { Forbidden, InvalidCaller } from "../errors.ts"
import { AdmissionMiddleware, CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import { InvalidCursor, Page, PAGE_FIELDS, PageCursor, PageQuery } from "../page.ts"
import { HandoffSuccess, RunSuccess } from "../payloads.ts"
import { ProjectHeaders } from "../protocol.ts"
import { BooleanFromQuery, IntFromQuery, NonNegativeIntFromQuery, SessionEdge } from "../schemas.ts"

const LINE_ERRORS = [MachineNotFound, MachineUnavailable, MachineIncompatible] as const

const PROCESS_ERRORS = [
  Forbidden,
  SessionNotFound,
  AmbiguousSession,
  SessionBusy,
  RuntimeUnreachable,
  NoRuntime,
  ...LINE_ERRORS,
] as const

const SESSION_ID = { name: "id", help: SESSION_ID_HELP }

const endpoints = HttpApiGroup.make("server.session").add(
  HttpApiEndpoint.get("session.list", "/api/session", {
    headers: ProjectHeaders,
    query: Schema.Struct({
      stopped: Schema.optional(BooleanFromQuery),
      allProjects: Schema.optional(BooleanFromQuery),
      issueId: Schema.optional(Schema.String),
      ...PageQuery,
    }),
    success: Schema.Struct({
      data: Schema.Array(Session.Info),
      cursor: PageCursor,
      machines: Schema.Array(Machine.Info),
    }).annotate({ identifier: "SessionPage" }),
    error: [Forbidden, ProjectNotFound, Issue.IssueNotFound, Issue.AmbiguousIssue, Issue.InvalidIssue, InvalidCursor],
  }).pipe(
    described("List sessions", "agent", {
      codemode: "default",
      cli: {
        command: "ls",
        brief: "List sessions that have not exited, as JSON",
        about:
          "Sessions that have not exited, as JSON: each session's agent, its state (waiting, running, idle, stopped or archived), the machine it runs on, its harness, provider and model, the sessions it links to, its task cut to 500 characters, and its latest result. The full task stays in the session's log; vibest ls --issue lists the sessions on an issue",
        fields: {
          stopped: {
            help: "Include sessions that are not running, archived ones too",
            default: false,
          },
          allProjects: {
            name: "all",
            short: "a",
            help: "Every project's sessions, not only this one",
          },
          issueId: {
            name: "issue",
            help: "Only the sessions on this issue (1, I-1 or an iss_ id prefix), whatever their state",
          },
          ...PAGE_FIELDS,
        },
        output: "page",
      },
    }),
  ),
  HttpApiEndpoint.get("session.get", "/api/session/:sessionId", {
    params: Schema.Struct({ sessionId: Schema.String.annotate({ description: SESSION_ID_HELP }) }),
    success: Session.Result,
    error: [Forbidden, SessionNotFound, AmbiguousSession, ...LINE_ERRORS],
  }).pipe(
    described("Get session", "agent", {
      codemode: "default",
      cli: {
        command: "result",
        brief: "A session and its latest reply, as JSON",
        about:
          "A session and its latest reply, as JSON: { session, reply } (the session.get operation; the command is named for what it is read for). For an id that exists the object is always returned; reply is null until the first result. Test reply, not the object",
        args: ["sessionId"],
        fields: { sessionId: SESSION_ID },
        output: "object",
      },
    }),
  ),
  HttpApiEndpoint.get("session.status", "/api/session/:sessionId/status", {
    params: Schema.Struct({ sessionId: Schema.String.annotate({ description: SESSION_ID_HELP }) }),
    success: Session.Status,
    error: [Forbidden, SessionNotFound, AmbiguousSession, ...LINE_ERRORS],
  }).pipe(described("Get session status: the agent's observed status, finished turns and git state", "agent")),
  HttpApiEndpoint.get("session.read", "/api/session/:sessionId/read", {
    params: Schema.Struct({ sessionId: Schema.String }),
    query: Schema.Struct({ lines: Schema.optional(IntFromQuery) }),
    success: Schema.Struct({
      text: Schema.String,
      terminal: Schema.optional(Terminal),
      view: Schema.optional(Schema.String),
    }),
    error: [Forbidden, SessionNotFound, AmbiguousSession, NoRuntime, RuntimeUnreachable, ...LINE_ERRORS],
  }).pipe(
    described("Read session terminal", "owner", {
      codemode: "default",
      cli: {
        command: "read",
        brief: "Print the last lines of a session's terminal",
        about:
          "Print the last lines of a session's terminal, as plain text, read now. Look here when a result says the execution ended without a reply or did not start. Not the entry session",
        args: ["sessionId"],
        fields: {
          sessionId: SESSION_ID,
          lines: { short: "n", help: "How many of the last lines to print, at most 500. Default 30", integer: true },
        },
        output: "terminal",
      },
    }),
  ),
  HttpApiEndpoint.post("session.run", "/api/session/run", {
    payload: Session.RunInput,
    success: RunSuccess,
    error: [
      InvalidCaller,
      Forbidden,
      MachineFailed,
      MachineNotFound,
      MachineUnavailable,
      MachineIncompatible,
      NoProject,
      NoCommit,
      PromptTooLarge,
      ExecutionAllocationFailed,
      HarnessUnavailable,
      NotInRepository,
      ProjectNotFound,
      NoCallingSession,
      NoHarnessChosen,
      NoRuntime,
      SessionRefused,
      PluginsNotActive,
      AgentNotFound,
      SessionNotFound,
      AmbiguousSession,
      RuntimeUnreachable,
      RuntimeIncompatible,
      Issue.IssueNotFound,
      Issue.AmbiguousIssue,
    ],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Run session", "agent")),
  HttpApiEndpoint.post("session.launch", "/api/session/launch", {
    headers: ProjectHeaders,
    payload: Entry.LaunchInput,
    success: Entry.Launched,
    error: [
      InvalidCaller,
      Forbidden,
      ProjectNotFound,
      SessionNotFound,
      SessionLaunchFailed,
      NoRuntime,
      SessionRefused,
      PluginsNotActive,
      AgentNotFound,
      ...LINE_ERRORS,
    ],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Start a project's entry session in a new terminal pane (bare vibest)", "user")),
  HttpApiEndpoint.post("session.attach", "/api/session/attach", {
    headers: ProjectHeaders,
    payload: Entry.AttachInput,
    success: Entry.Attached,
    error: [
      InvalidCaller,
      Forbidden,
      ProjectNotFound,
      SessionNotFound,
      SessionLaunchFailed,
      AgentNotFound,
      RuntimeUnreachable,
      RuntimeIncompatible,
    ],
  })
    .middleware(UserMiddleware)
    .pipe(described("Find the entry session that bare vibest attaches this terminal to", "cli")),
  HttpApiEndpoint.post("session.claim", "/api/session/claim", {
    headers: ProjectHeaders,
    payload: Entry.ClaimInput,
    success: Entry.Claimed,
    error: [
      InvalidCaller,
      Forbidden,
      ProjectNotFound,
      SessionNotFound,
      NoHarnessChosen,
      SessionRefused,
      PluginsNotActive,
      RuntimeUnreachable,
      RuntimeIncompatible,
      HarnessUnavailable,
      NoRuntime,
      SessionLaunchFailed,
      AgentNotFound,
    ],
  })
    .middleware(UserMiddleware)
    .middleware(AdmissionMiddleware)
    .pipe(described("Start the entry session in the calling terminal (bare vibest)", "cli")),
  HttpApiEndpoint.post("session.send", "/api/session/:sessionId/send", {
    params: Schema.Struct({ sessionId: Schema.String }),
    payload: Session.SendInput,
    success: Schema.Struct({ ...SessionRef.fields, notes: Schema.optional(Schema.Array(MachineNote)) }),
    error: [...PROCESS_ERRORS],
  })
    .middleware(AdmissionMiddleware)
    .pipe(
      described("Send message to session", ["owner", "session"], {
        cli: {
          command: "send",
          brief: "Queue a message for a session",
          about:
            "Queue a message for a session and print at once. It is delivered when the session is idle, and does not interrupt a running execution unless --steer is given. For a resumable session started with vibest run, sending after its pane closes or its harness exits reopens the conversation in a new pane",
          args: ["sessionId", "text"],
          fields: {
            sessionId: SESSION_ID,
            text: { help: TEXT_HELP, stdin: true },
            delivery: {
              name: "steer",
              flag: "steer",
              help: "Send delivery steer: interrupt the running execution, as vibest interrupt does, and deliver this message next, before any message already queued. On an idle session it is a plain send. Needs the right to interrupt that session. Without it the delivery is queue",
            },
          },
          hide: ["actor"],
          output: "queued",
        },
      }),
    ),
  HttpApiEndpoint.post("session.interrupt", "/api/session/:sessionId/interrupt", {
    params: Schema.Struct({ sessionId: Schema.String }),
    success: Schema.Struct({ ...SessionRef.fields, message: Schema.String }),
    error: [...PROCESS_ERRORS],
  })
    .middleware(AdmissionMiddleware)
    .pipe(
      described("Interrupt session", "owner", {
        cli: {
          command: "interrupt",
          brief: "Stop a session's running execution",
          about:
            "Stop a session's running execution. The session stays, and that execution sends no reply. Not the entry session: end that one in its terminal",
          args: ["sessionId"],
          fields: { sessionId: SESSION_ID },
        },
      }),
    ),
  HttpApiEndpoint.post("session.stop", "/api/session/:sessionId/stop", {
    params: Schema.Struct({ sessionId: Schema.String }),
    success: Schema.Struct({ ...SessionRef.fields, message: Schema.String }),
    error: [...PROCESS_ERRORS],
  })
    .middleware(AdmissionMiddleware)
    .pipe(
      described("Stop session process", "owner", {
        cli: {
          command: "stop",
          brief: "End a session process; the next send resumes it",
          about: "End the session process and keep the session; the next vibest send resumes it",
          args: ["sessionId"],
          fields: { sessionId: SESSION_ID },
        },
      }),
    ),
  HttpApiEndpoint.post("session.handoff", "/api/session/:sessionId/handoff", {
    params: Schema.Struct({ sessionId: Schema.String.annotate({ description: SESSION_ID_HELP }) }),
    payload: Session.HandoffInput,
    success: HandoffSuccess,
    error: [
      ...PROCESS_ERRORS,
      ExecutionAllocationFailed,
      HandoffRefused,
      HarnessUnavailable,
      NoHarnessChosen,
      SessionRefused,
      PluginsNotActive,
      SessionLaunchFailed,
    ],
  })
    .middleware(AdmissionMiddleware)
    .pipe(
      described("Hand a session over to another carrier", "owner", {
        cli: {
          command: "handoff",
          about:
            "Hand this session over to another harness, provider or model; the session id and conversation continue",
          args: ["sessionId"],
          fields: {
            sessionId: SESSION_ID,
            harness:
              "The harness to run the session on. Leave it out to keep the current one; then --provider and --model change only what you pass",
            provider: "The provider. With --harness, leave it out for that harness's default",
            model: "The model. With --harness or --provider, leave it out for the default. See vibest harness models",
            machine: {
              help: "The machine the session runs on; a handoff to another machine is refused",
              nonEmpty: true,
            },
          },
        },
      }),
    ),
  HttpApiEndpoint.post("session.archive", "/api/session/:sessionId/archive", {
    params: Schema.Struct({ sessionId: Schema.String }),
    payload: Session.ArchiveInput,
    success: Schema.NullOr(ArchiveOutcome),
    error: [...PROCESS_ERRORS],
  })
    .middleware(AdmissionMiddleware)
    .pipe(
      described("Archive session", "owner", {
        cli: {
          command: "archive",
          brief: "End a session for good and remove its clean worktree",
          about:
            "End a session for good. Closes its terminal and removes a clean worktree. Keeps the record, its messages, replies and branch. Not the entry session: end that one in its terminal",
          args: ["sessionId"],
          fields: {
            sessionId: SESSION_ID,
            keepWorktree: { help: "End the session and keep its worktree", default: false },
          },
        },
      }),
    ),
  HttpApiEndpoint.post("session.link", "/api/session/link", {
    headers: ProjectHeaders,
    payload: Session.LinkInput,
    success: Schema.Struct({ edges: Schema.Array(SessionEdge) }),
    error: [Forbidden, SessionNotFound, AmbiguousSession, ProjectNotFound, ...LINE_ERRORS],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Link sessions", "agent")),
  HttpApiEndpoint.post("session.unlink", "/api/session/unlink", {
    headers: ProjectHeaders,
    payload: Session.LinkInput,
    success: Schema.Struct({ edges: Schema.Array(SessionEdge) }),
    error: [Forbidden, SessionNotFound, AmbiguousSession, ProjectNotFound, ...LINE_ERRORS],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Unlink sessions", "agent")),
  HttpApiEndpoint.post("session.seen", "/api/session/:sessionId/seen", {
    params: Schema.Struct({ sessionId: Schema.String }),
    payload: Session.SeenInput,
    success: HttpApiSchema.NoContent,
    error: [Forbidden, SessionNotFound, RuntimeUnreachable],
  })
    .middleware(UserMiddleware)
    .middleware(AdmissionMiddleware)
    .pipe(described("Mark session seen", "user")),
  HttpApiEndpoint.get("experimental.session.log", "/api/experimental/session/:sessionId/log", {
    params: Schema.Struct({ sessionId: Schema.String }),
    query: Schema.Struct({
      after: Schema.optional(NonNegativeIntFromQuery).annotateKey({
        description: "Only events after this sequence number: 0 or left out reads from the start, cursor.next reads on",
      }),
      limit: PageQuery.limit,
    }),
    success: Page("SessionLog", Event.Stored),
    error: [Forbidden, SessionNotFound, ...LINE_ERRORS],
  })
    .middleware(UserMiddleware)
    .pipe(
      described("Read the session log", "user", {
        description:
          "Read one session's stored facts in order, internal ones included, a page at a time: cursor.next is the after of the next page. A read, not a subscription: live facts are on event.subscribe.",
      }),
    ),
)

export type SessionEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const SessionGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "session",
      description: "Agent sessions: start, list, read, message, interrupt, stop, hand off, archive, link",
    }),
  )
