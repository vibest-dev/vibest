import { ArchiveOutcome } from "@vibest/schema/archive"
import { Command } from "@vibest/schema/command"
import { Entry } from "@vibest/schema/entry"
import {
  Environment,
  EnvironmentFailed,
  EnvironmentIncompatible,
  EnvironmentUnavailable,
  NoCommit,
  NoProject,
  PromptTooLarge,
  EnvironmentNotFound,
} from "@vibest/schema/environment"
import { Event } from "@vibest/schema/event"
import { Form } from "@vibest/schema/form"
import { ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
import { SessionPrefix } from "@vibest/schema/id"
import { InboxItem } from "@vibest/schema/inbox-item"
import { Issue } from "@vibest/schema/issue"
import { Permission } from "@vibest/schema/permission"
import { PluginsNotActive, SessionRefused } from "@vibest/schema/plugin"
import { ProjectNotFound } from "@vibest/schema/project"
import {
  ExecutionAllocationFailed,
  RequestConflict,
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
  SessionArchiveRefused,
  SessionBusy,
  AgentNotFound,
  Session,
} from "@vibest/schema/session"
import { SessionModel } from "@vibest/schema/session-model"
import { Transcript } from "@vibest/schema/transcript"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiSchema } from "effect/http-api"

import { SESSION_ID_HELP, TEXT_HELP } from "../cli.ts"
import { callerGroup, described } from "../endpoint.ts"
import { Forbidden, InvalidCaller } from "../errors.ts"
import { AdmissionMiddleware } from "../middleware.ts"
import { InvalidCursor, Page, PAGE_FIELDS, PageQuery } from "../page.ts"
import { ProjectHeaders } from "../protocol.ts"
import { BooleanFromQuery, IntFromQuery, NonNegativeIntFromQuery } from "../schemas.ts"

const LINE_ERRORS = [EnvironmentNotFound, EnvironmentUnavailable, EnvironmentIncompatible] as const

const sessionParam = Schema.String.check(Schema.isPattern(SessionPrefix))

const sessionParamHelp = sessionParam.annotate({ description: SESSION_ID_HELP })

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

const SessionPage = Page("SessionPage", Session.Info, { environments: Schema.Array(Environment.Info) })

const SessionLog = Page("SessionLog", Event.Stored)

export { SessionLog, SessionPage }

export const SessionGroup = callerGroup(
  "session",
  {
    description: "Agent sessions: start, list, read, message, interrupt, stop, hand off, archive, link",
    strictPayload: true,
  },
  HttpApiEndpoint.get("session.list", "/api/session", {
    headers: ProjectHeaders,
    query: Schema.Struct({
      stopped: Schema.optional(BooleanFromQuery),
      archived: Schema.optional(BooleanFromQuery),
      allProjects: Schema.optional(BooleanFromQuery),
      ...PageQuery,
    }),
    success: SessionPage,
    error: [Forbidden, ProjectNotFound, InvalidCursor],
  }).pipe(
    described("List sessions", "agent", {
      codemode: "default",
      cli: {
        command: "ls",
        hide: ["archived"],
        brief: "List this project's sessions that have not exited (every project's with --all), as JSON",
        about:
          "List this project's sessions that have not exited (every project's with --all), as JSON, one page at a time, with every other environment and its connection state. A session's task is cut to 500 characters; the full task stays in the session's log. Use vibest issue get <n> for the sessions on one issue",
        fields: {
          stopped: {
            help: "Include sessions that are not running, archived ones too",
            default: false,
          },
          archived: {
            help: "With stopped=true, set archived=false to leave out archived sessions",
          },
          allProjects: {
            name: "all",
            short: "a",
            help: "Every project's sessions; an agent session sees only its own project",
          },
          ...PAGE_FIELDS,
        },
        output: "page",
      },
    }),
  ),
  HttpApiEndpoint.get("session.get", "/api/session/:sessionId", {
    params: Schema.Struct({ sessionId: sessionParamHelp }),
    success: Session.Result,
    error: [Forbidden, SessionNotFound, AmbiguousSession, ...LINE_ERRORS],
  }).pipe(
    described("Get session", "agent", {
      codemode: "default",
      cli: {
        command: "result",
        brief: "A session and its latest reply, as JSON",
        about:
          "A session and its latest reply (the session.get operation; the command is named for what it is read for). For an id that exists the object is always returned; its reply is null until the first result, so test the reply, not the object",
        args: ["sessionId"],
        fields: { sessionId: SESSION_ID },
        output: "object",
      },
    }),
  ),
  HttpApiEndpoint.get("session.status", "/api/session/status", {
    headers: ProjectHeaders,
    success: Session.Statuses,
    error: [Forbidden, ProjectNotFound],
  }).pipe(
    described(
      "Get session statuses: a map from session id to the agent's observed status, finished turns and git state",
      "agent",
    ),
  ),
  HttpApiEndpoint.get("session.read", "/api/session/:sessionId/read", {
    params: Schema.Struct({ sessionId: sessionParam }),
    query: Schema.Struct({ lines: Schema.optional(IntFromQuery) }),
    success: Session.Screen,
    error: [Forbidden, SessionNotFound, AmbiguousSession, NoRuntime, RuntimeUnreachable, ...LINE_ERRORS],
  }).pipe(
    described("Read session terminal", "owner", {
      codemode: "default",
      cli: {
        command: "read",
        brief: "Print the last lines of a session's terminal",
        about:
          "Print the last lines of a session's terminal, as plain text, read now. Look here when a result says the execution ended without a reply or did not start",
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
    success: Session.Ack,
    error: [
      InvalidCaller,
      Forbidden,
      EnvironmentFailed,
      EnvironmentNotFound,
      EnvironmentUnavailable,
      EnvironmentIncompatible,
      NoProject,
      NoCommit,
      PromptTooLarge,
      ExecutionAllocationFailed,
      RequestConflict,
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
    .pipe(
      described("Run session", "agent", {
        here: "process",
        description: "Starts a session in the environment named by environmentId in the body, or here when omitted.",
      }),
    ),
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
      Session.FilesTooLarge,
      ...LINE_ERRORS,
    ],
  })
    .middleware(AdmissionMiddleware)
    .pipe(
      described("Start a new root session of a project, or reopen one, in a new terminal pane (bare vibest)", "agent"),
    ),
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
      NoRuntime,
      AgentNotFound,
      RuntimeUnreachable,
      RuntimeIncompatible,
    ],
  }).pipe(
    described(
      "Find where bare vibest opens a session for this terminal, and whether the session it reopens runs elsewhere",
      "agent",
      { here: "process", raw: false },
    ),
  ),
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
    .middleware(AdmissionMiddleware)
    .pipe(
      described("Start a new root session, or reopen one, in the calling terminal (bare vibest)", "agent", {
        here: "process",
        raw: false,
      }),
    ),
  HttpApiEndpoint.post("session.send", "/api/session/:sessionId/send", {
    params: Schema.Struct({ sessionId: sessionParam }),
    headers: { [ENVIRONMENT_ID_HEADER]: Schema.optional(Environment.Id) },
    payload: Session.SendInput,
    success: Session.Ack,
    error: [...PROCESS_ERRORS, RequestConflict, Session.FilesTooLarge],
  })
    .middleware(AdmissionMiddleware)
    .pipe(
      described("Send message to session", ["owner", "session"], {
        description:
          "A user's text that begins with a slash and the name of a command the agent offers now (experimental.command.list) runs that command; any other text is a message.",
        cli: {
          command: "send",
          brief: "Queue a message for a session",
          about:
            "Queue a message for a session and print at once. It is delivered when the session is idle. For a resumable session started with vibest run, sending after its pane closes or its harness exits reopens the conversation in a new pane",
          args: ["sessionId", "text"],
          fields: {
            sessionId: SESSION_ID,
            text: { help: TEXT_HELP, stdin: true },
            delivery: {
              name: "steer",
              flag: "steer",
              help: "Send delivery steer: delivered at the session's next step without stopping it; a harness that cannot take it mid-turn is interrupted first. On an idle session it is a plain send. Without it the delivery is queue",
            },
          },
          hide: ["actor", "files"],
          output: "object",
        },
      }),
    ),
  HttpApiEndpoint.post("session.interrupt", "/api/session/:sessionId/interrupt", {
    params: Schema.Struct({ sessionId: sessionParam }),
    success: Session.Ack,
    error: [...PROCESS_ERRORS],
  })
    .middleware(AdmissionMiddleware)
    .pipe(
      described("Interrupt session", "owner", {
        cli: {
          command: "interrupt",
          brief: "Stop a session's running execution",
          about: "Stop a session's running execution. The session stays, and that execution sends no reply",
          args: ["sessionId"],
          fields: { sessionId: SESSION_ID },
        },
      }),
    ),
  HttpApiEndpoint.post("session.stop", "/api/session/:sessionId/stop", {
    params: Schema.Struct({ sessionId: sessionParam }),
    success: Session.Ack,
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
    params: Schema.Struct({ sessionId: sessionParamHelp }),
    payload: Session.HandoffInput,
    success: Session.Ack,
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
            model:
              "The model. With --harness or --provider, leave it out for the default. See vibest harness models <harness>",
          },
        },
      }),
    ),
  HttpApiEndpoint.post("session.archive", "/api/session/:sessionId/archive", {
    params: Schema.Struct({ sessionId: sessionParam }),
    payload: Session.ArchiveInput,
    success: ArchiveOutcome,
    error: [...PROCESS_ERRORS, SessionArchiveRefused],
  })
    .middleware(AdmissionMiddleware)
    .pipe(
      described("Archive session", "owner", {
        cli: {
          command: "archive",
          brief: "End one or more sessions for good and remove their worktrees",
          about:
            "End one or more sessions for good. Closes each terminal. Saves unsaved work in refs/vibest/<session id> for 90 days before removing the worktree. Keeps the record, its messages, replies and branch. With several ids, archives them in order with one result line each; a failure does not stop the rest and exits non-zero",
          args: ["sessionId"],
          repeat: "sessionId",
          fields: {
            sessionId: SESSION_ID,
            keepWorktree: { help: "End the session and keep its worktree", default: false },
            yes: {
              help: "Archive even when it has queued messages it has not taken, and drop them without telling their senders",
              default: false,
            },
          },
        },
      }),
    ),
  HttpApiEndpoint.post("session.markSeen", "/api/session/:sessionId/mark-seen", {
    params: Schema.Struct({ sessionId: sessionParam }),
    success: Session.Ack,
    error: [Forbidden, SessionNotFound, AmbiguousSession, ...LINE_ERRORS],
  }).pipe(
    described("Mark a session as seen by the user", "user", {
      description:
        "A client calls it while the user looks at a session whose needs is look. The session then needs nothing until it finishes again, on every client. A message or prompt of the user marks it too.",
    }),
  ),
  HttpApiEndpoint.post("session.link", "/api/session/link", {
    headers: ProjectHeaders,
    payload: Session.LinkInput,
    success: Session.Edges,
    error: [Forbidden, SessionNotFound, AmbiguousSession, ProjectNotFound, ...LINE_ERRORS],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Link sessions", "agent")),
  HttpApiEndpoint.post("session.unlink", "/api/session/unlink", {
    headers: ProjectHeaders,
    payload: Session.LinkInput,
    success: Session.Edges,
    error: [Forbidden, SessionNotFound, AmbiguousSession, ProjectNotFound, ...LINE_ERRORS],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Unlink sessions", "agent")),
  HttpApiEndpoint.get("experimental.session.log", "/api/experimental/session/:sessionId/log", {
    params: Schema.Struct({ sessionId: sessionParam }),
    query: Schema.Struct({
      after: Schema.optional(NonNegativeIntFromQuery).annotateKey({
        description: "Only events after this sequence number: 0 or left out reads from the start, cursor.next reads on",
      }),
      limit: PageQuery.limit,
    }),
    success: SessionLog,
    error: [Forbidden, SessionNotFound, ...LINE_ERRORS],
  }).pipe(
    described("Read the session log", "agent", {
      description:
        "Read one session's stored facts in order, internal ones included, a page at a time: cursor.next is the after of the next page. A read, not a subscription: live facts are on event.subscribe.",
    }),
  ),
  HttpApiEndpoint.get("experimental.session.message.list", "/api/experimental/session/:sessionId/message", {
    params: Schema.Struct({ sessionId: sessionParam }),
    query: Schema.Struct({
      limit: PageQuery.limit,
      cursor: Schema.optional(Schema.String).annotateKey({
        description: "The cursor.next of a page for older messages, or its cursor.previous for newer ones",
      }),
    }),
    success: Transcript.MessagePage,
    error: [Forbidden, SessionNotFound, InvalidCursor, ...LINE_ERRORS],
  }).pipe(
    described("List a session's messages", "user", {
      description:
        "The conversation as the session's harness recorded it, as AI SDK UI messages, the newest first. A message of the role system says that a turn ended, how, and what it changed. Read with the kept cursor.previous when session.message.updated says so, on event.subscribe with the session's sessionId: it answers what was written since, up to 50 messages also with a smaller limit, and a message that has grown again under its id. When more came, or the harness started a new record, the cursor is an InvalidCursor: list again without one. Questions and to-do lists come with the harness's own data. Files and plans come without their content, which experimental.session.message.get answers; what the agent thought, and what its other steps were given and answered, neither says.",
    }),
  ),
  HttpApiEndpoint.get("experimental.session.message.get", "/api/experimental/session/:sessionId/message/:messageId", {
    params: Schema.Struct({ sessionId: sessionParam, messageId: Schema.String }),
    query: Schema.Struct({
      part: Schema.optional(Schema.String).annotateKey({
        description: "Only the part of this `ref`, as a list gives it, such as one picture; the others are left out",
      }),
    }),
    success: Transcript.MessageAnswer,
    error: [Forbidden, SessionNotFound, Transcript.MessageNotFound, ...LINE_ERRORS],
  }).pipe(
    described("Get one message of a session", "user", {
      description: "With the content of its files and plans, which a list leaves out.",
    }),
  ),
  HttpApiEndpoint.get("experimental.session.inbox.list", "/api/experimental/session/:sessionId/inbox", {
    params: Schema.Struct({ sessionId: sessionParam }),
    success: Page("SessionInboxPage", InboxItem.Info),
    error: [Forbidden, SessionNotFound, ...LINE_ERRORS],
  }).pipe(
    described("List the messages that wait for a session", "user", {
      description:
        "From the user, other agents and vibest, the oldest first, and those that could not be delivered, with why. The session.inbox events on event.subscribe say when to read again.",
    }),
  ),
  HttpApiEndpoint.patch("experimental.session.inbox.update", "/api/experimental/session/:sessionId/inbox/:inboxId", {
    params: Schema.Struct({ sessionId: sessionParam, inboxId: IntFromQuery }),
    payload: InboxItem.UpdateInput,
    success: HttpApiSchema.NoContent,
    error: [Forbidden, SessionNotFound, InboxItem.InboxItemNotWaiting, ...LINE_ERRORS],
  }).pipe(described("Change when a waiting message is delivered", "user")),
  HttpApiEndpoint.delete("experimental.session.inbox.cancel", "/api/experimental/session/:sessionId/inbox/:inboxId", {
    params: Schema.Struct({ sessionId: sessionParam, inboxId: IntFromQuery }),
    success: InboxItem.CancelledAnswer,
    error: [Forbidden, SessionNotFound, InboxItem.InboxItemNotWaiting, ...LINE_ERRORS],
  }).pipe(
    described("Take a waiting message out of a session's inbox", "user", {
      description: "Answers it with the content of its files, to change it and send it again.",
    }),
  ),
  HttpApiEndpoint.get("experimental.session.permission.list", "/api/experimental/session/:sessionId/permission", {
    params: Schema.Struct({ sessionId: sessionParam }),
    success: Page("SessionPermissionPage", Permission.Info),
    error: [Forbidden, SessionNotFound, ...LINE_ERRORS],
  }).pipe(
    described("List the permissions a session asks for", "user", {
      description:
        "The open ones, the oldest first. permission.asked and permission.replied on event.subscribe tell of each. The harness's terminal asks the same, and the first answer counts.",
    }),
  ),
  HttpApiEndpoint.post(
    "experimental.session.permission.reply",
    "/api/experimental/session/:sessionId/permission/:requestId/reply",
    {
      params: Schema.Struct({ sessionId: sessionParam, requestId: Schema.String }),
      payload: Permission.Reply,
      success: HttpApiSchema.NoContent,
      error: [Forbidden, SessionNotFound, Permission.PermissionNotFound, ...LINE_ERRORS],
    },
  ).pipe(
    described("Answer a permission a session asks for", "user", {
      description: "Gives the user's answer to the harness, which applies its own rules to it.",
    }),
  ),
  HttpApiEndpoint.get("experimental.session.form.list", "/api/experimental/session/:sessionId/form", {
    params: Schema.Struct({ sessionId: sessionParam }),
    success: Page("SessionFormPage", Form.Info),
    error: [Forbidden, SessionNotFound, ...LINE_ERRORS],
  }).pipe(
    described("List the forms a session asks the user to fill in", "user", {
      description:
        "Its open questions and plans to approve, the oldest first. form.created, form.replied and form.cancelled on event.subscribe tell of each. The harness's terminal asks the same, and the first answer counts.",
    }),
  ),
  HttpApiEndpoint.post("experimental.session.form.reply", "/api/experimental/session/:sessionId/form/:formId/reply", {
    params: Schema.Struct({ sessionId: sessionParam, formId: Schema.String }),
    payload: Form.Reply,
    success: HttpApiSchema.NoContent,
    error: [Forbidden, SessionNotFound, Form.FormNotFound, Form.InvalidFormAnswer, ...LINE_ERRORS],
  }).pipe(described("Answer a form of a session", "user")),
  HttpApiEndpoint.delete("experimental.session.form.cancel", "/api/experimental/session/:sessionId/form/:formId", {
    params: Schema.Struct({ sessionId: sessionParam, formId: Schema.String }),
    query: Schema.Struct({
      message: Schema.optional(Schema.String).annotateKey({
        description:
          "What the agent should do instead. Without it the agent stops, as in its terminal; a form that closes only with an answer stays open, and the call answers InvalidFormAnswer",
      }),
    }),
    success: HttpApiSchema.NoContent,
    error: [Forbidden, SessionNotFound, Form.FormNotFound, Form.InvalidFormAnswer, ...LINE_ERRORS],
  }).pipe(described("Decline a form of a session", "user")),
  HttpApiEndpoint.post(
    "experimental.session.message.resend",
    "/api/experimental/session/:sessionId/message/:messageId/resend",
    {
      params: Schema.Struct({ sessionId: sessionParam, messageId: Schema.String }),
      payload: Transcript.EditInput,
      success: HttpApiSchema.NoContent,
      error: [Forbidden, SessionNotFound, Transcript.MessageNotFound, Transcript.MessageNotEdited, ...LINE_ERRORS],
    },
  ).pipe(
    described("Change an earlier message of yours and go on from there", "user", {
      description:
        "The agent forgets this message and everything after it and is sent the new text; files stay as they are. Only while it rests, a stopped session being started first, and with a harness whose harness.get says editMessages.",
    }),
  ),
  HttpApiEndpoint.post("experimental.session.switchModel", "/api/experimental/session/:sessionId/model", {
    params: Schema.Struct({ sessionId: sessionParam }),
    payload: SessionModel.SwitchInput,
    success: HttpApiSchema.NoContent,
    error: [Forbidden, SessionNotFound, SessionModel.ModelNotSwitched, ...LINE_ERRORS],
  }).pipe(
    described("Switch a running session's model and effort", "user", {
      description:
        "Answers once the harness has switched. The models and their variants are in harness.models; switchModel of harness.get says whether the harness can, and whether new sessions get the model too.",
    }),
  ),
  HttpApiEndpoint.post("experimental.session.command", "/api/experimental/session/:sessionId/command", {
    params: Schema.Struct({ sessionId: sessionParam }),
    payload: Command.Input,
    success: HttpApiSchema.NoContent,
    error: [
      Forbidden,
      SessionNotFound,
      Command.CommandNotFound,
      Command.CommandNeedsTerminal,
      Session.FilesTooLarge,
      ...LINE_ERRORS,
    ],
  }).pipe(
    described("Run a command or skill of a session's harness", "user", {
      description:
        "It waits in the inbox like a message, and what it does shows in the conversation. experimental.command.list lists the commands.",
    }),
  ),
  HttpApiEndpoint.get("experimental.session.contextUsage", "/api/experimental/session/:sessionId/context/usage", {
    params: Schema.Struct({ sessionId: sessionParam }),
    success: SessionModel.ContextUsageAnswer,
    error: [Forbidden, SessionNotFound, ...LINE_ERRORS],
  }).pipe(
    described("Get how full a session's context is", "user", {
      description: "session.usage.updated on event.subscribe brings each new measure.",
    }),
  ),
)
