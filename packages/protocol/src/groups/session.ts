import { ArchiveOutcome } from "@vibest/schema/archive"
import { Chat } from "@vibest/schema/chat"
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
import { ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
import { SessionPrefix } from "@vibest/schema/id"
import { Issue } from "@vibest/schema/issue"
import { PluginsNotActive, SessionRefused } from "@vibest/schema/plugin"
import { ProjectNotFound } from "@vibest/schema/project"
import { Request } from "@vibest/schema/request"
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
import { Transcript } from "@vibest/schema/transcript"
import { Turn } from "@vibest/schema/turn"
import { Vcs } from "@vibest/schema/vcs"
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { SESSION_ID_HELP, TEXT_HELP } from "../cli.ts"
import { described } from "../endpoint.ts"
import { Forbidden, InvalidCaller } from "../errors.ts"
import { AdmissionMiddleware, CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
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

const TurnPage = Page("TurnPage", Turn.Info)

const TURN_PARAMS = {
  sessionId: sessionParamHelp,
  executionId: IntFromQuery.annotateKey({ description: "A turn of the session: its executionId" }),
}

const TURN_FIELDS = {
  sessionId: SESSION_ID,
  executionId: { name: "turn", help: "A turn's executionId, from vibest turn ls", integer: true },
}

export { SessionLog, SessionPage, TurnPage }

const endpoints = HttpApiGroup.make("server.session").add(
  HttpApiEndpoint.get("session.list", "/api/session", {
    headers: ProjectHeaders,
    query: Schema.Struct({
      stopped: Schema.optional(BooleanFromQuery),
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
        brief: "List this project's sessions that have not exited (every project's with --all), as JSON",
        about:
          "List this project's sessions that have not exited (every project's with --all), as JSON, one page at a time (more when cursor.next is set: pass it as --cursor), with every other environment and its connection state. A session's task is cut to 500 characters; the full task stays in the session's log. Use vibest issue get <n> for the sessions on one issue",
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
    error: [...PROCESS_ERRORS, RequestConflict],
  })
    .middleware(AdmissionMiddleware)
    .pipe(
      described("Send message to session", ["owner", "session"], {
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
          brief: "End a session for good and remove its clean worktree",
          about:
            "End a session for good. Closes its terminal and removes a clean worktree. Keeps the record, its messages, replies and branch",
          args: ["sessionId"],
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
  HttpApiEndpoint.get("experimental.session.queue", "/api/experimental/session/:sessionId/queue", {
    params: Schema.Struct({ sessionId: sessionParam }),
    success: Page("SessionQueue", Session.QueuedMessage),
    error: [Forbidden, SessionNotFound, ...LINE_ERRORS],
  }).pipe(
    described("List the messages that wait for a session", "user", {
      description:
        "The messages not yet handed to the session, in the order it gets them. session.inbox events on event.subscribe say when to read again. To send one now, take it back and send it with delivery steer.",
    }),
  ),
  HttpApiEndpoint.delete("experimental.session.takeBack", "/api/experimental/session/:sessionId/queue/:messageId", {
    params: Schema.Struct({ sessionId: sessionParam, messageId: IntFromQuery }),
    success: Session.TakenBack,
    error: [Forbidden, SessionNotFound, Session.MessageNotQueued, ...LINE_ERRORS],
  }).pipe(
    described("Take back a message that waits for a session", "user", {
      description:
        "Only a message the person sent. Answers its text and files, in the form session.send takes, to change and send again.",
    }),
  ),
  HttpApiEndpoint.get("experimental.session.requests", "/api/experimental/session/:sessionId/request", {
    params: Schema.Struct({ sessionId: sessionParam }),
    success: Page("SessionRequests", Request.Info),
    error: [Forbidden, SessionNotFound, ...LINE_ERRORS],
  }).pipe(
    described("List what a session's harness asks the person", "user", {
      description:
        "Open permission requests, questions and plans to approve, with the harness's own choices. session.request.changed on event.subscribe says when to read again. The harness's terminal shows the same, and the first answer counts.",
    }),
  ),
  HttpApiEndpoint.post("experimental.session.answer", "/api/experimental/session/:sessionId/request/:requestId", {
    params: Schema.Struct({ sessionId: sessionParam, requestId: Schema.String }),
    payload: Request.Answer,
    success: HttpApiSchema.NoContent,
    error: [Forbidden, SessionNotFound, Request.RequestNotOpen, ...LINE_ERRORS],
  }).pipe(
    described("Answer what a session's harness asks the person", "user", {
      description: "Gives the person's answer to the harness, which applies its own rules to it.",
    }),
  ),
  HttpApiEndpoint.get("experimental.session.transcript", "/api/experimental/session/:sessionId/transcript", {
    params: Schema.Struct({ sessionId: sessionParam }),
    query: Schema.Struct({
      before: Schema.optional(Schema.String).annotateKey({
        description: "Older messages: the cursor.before of a page",
      }),
      after: Schema.optional(Schema.String).annotateKey({
        description: "Messages written since a page, its last turn again included: the cursor.after of that page",
      }),
      part: Schema.optional(Schema.String).annotateKey({
        description: "Answer one reasoning, tool or file part's full content instead of a page: the part's ref",
      }),
      limit: PageQuery.limit,
    }),
    success: Transcript.Answer,
    error: [Forbidden, SessionNotFound, InvalidCursor, Transcript.PartNotFound, ...LINE_ERRORS],
  }).pipe(
    described("Read the session transcript", "user", {
      description:
        "The conversation as the session's harness recorded it, as AI SDK UI messages: the last messages first, older ones with before, new ones with after (replaced is true when the harness started a new transcript, and the page is its latest messages). turns says what each turn on the page did. Pages carry no reasoning text, tool output or picture; part answers one part's full content. session.transcript.changed on event.subscribe says when to read with after.",
    }),
  ),
  HttpApiEndpoint.get("experimental.session.chat", "/api/experimental/session/:sessionId/chat", {
    params: Schema.Struct({ sessionId: sessionParam }),
    success: Chat.Info,
    error: [Forbidden, SessionNotFound, ...LINE_ERRORS],
  }).pipe(
    described("Get a session's model, effort, context and commands", "user", {
      description:
        "What the running harness reports: the model and effort in use, how full the context is, the commands and skills that can be finished in the chat, and what became of the changes asked of it. A harness that reports nothing answers the model it was started with. session.chat.changed on event.subscribe says when to read again.",
    }),
  ),
  HttpApiEndpoint.post("experimental.session.control", "/api/experimental/session/:sessionId/chat", {
    params: Schema.Struct({ sessionId: sessionParam }),
    payload: Chat.Control,
    success: Chat.Asked,
    error: [Forbidden, SessionNotFound, Chat.ControlNotOffered, ...LINE_ERRORS],
  }).pipe(
    described("Change a running session's model or effort, or run a command of its harness", "user", {
      description:
        "Asks it of the running harness and answers its id; controls of experimental.session.chat says under that id that it waits, that it is done, or why it failed. A command waits until the turn has ended. What the harness does not take within 10 seconds has failed. harness.models lists the models.",
    }),
  ),
  HttpApiEndpoint.get("experimental.session.live", "/api/experimental/session/:sessionId/transcript/live", {
    params: Schema.Struct({ sessionId: sessionParam }),
    success: HttpApiSchema.StreamSse({ data: Transcript.Live, keepAlive: "15 seconds" }),
    error: [Forbidden, SessionNotFound, ...LINE_ERRORS],
  }).pipe(
    described("Follow what a session's agent writes now", "user", {
      description:
        "A stream of the text and reasoning the agent is writing and the transcript does not have yet. Each item holds all of it and takes the place of the last one; an item without parts says the transcript has it now: read with after, then drop it. A harness that records whole steps only sends nothing.",
    }),
  ),
  HttpApiEndpoint.get("experimental.session.turns", "/api/experimental/session/:sessionId/execution", {
    params: Schema.Struct({ sessionId: sessionParamHelp }),
    query: Schema.Struct(PageQuery),
    success: TurnPage,
    error: [Forbidden, SessionNotFound, InvalidCursor, ...LINE_ERRORS],
  }).pipe(
    described("List the turns of a session, newest first, with what each one changed", "user", {
      description:
        "A turn is one execution of the session. changes counts what changed in the session's folder between the start and the end of the turn, new files included and files Git ignores left out.",
      cli: {
        command: "turn ls",
        brief: "A session's turns, newest first, with how much each one changed",
        about:
          "A session's turns, newest first, with how much each one changed in the session's folder. changes is null while a turn runs and when no files were saved for it",
        args: ["sessionId"],
        fields: { sessionId: SESSION_ID, ...PAGE_FIELDS },
        output: "page",
      },
    }),
  ),
  HttpApiEndpoint.get(
    "experimental.session.turnDiff",
    "/api/experimental/session/:sessionId/execution/:executionId/diff",
    {
      params: Schema.Struct(TURN_PARAMS),
      success: Page("TurnDiffPage", Vcs.FileDiff),
      error: [Forbidden, SessionNotFound, Turn.TurnNotFound, Turn.TurnUnavailable, ...LINE_ERRORS],
    },
  ).pipe(
    described("The changes of one turn as one patch per file", "user", {
      description: "From the start of the turn to its end, or to now while it runs.",
      cli: {
        command: "turn diff",
        brief: "What one turn changed, as one patch per file",
        about:
          "What changed in the session's folder during one turn, as one patch per file, new files included. While the turn runs it is what changed until now",
        args: ["sessionId", "executionId"],
        fields: TURN_FIELDS,
        output: "page",
      },
    }),
  ),
  HttpApiEndpoint.post("experimental.session.turnRestore", "/api/experimental/session/:sessionId/restore", {
    params: Schema.Struct({ sessionId: sessionParamHelp }),
    payload: Turn.RestoreInput,
    success: Turn.Restore,
    error: [
      Forbidden,
      SessionNotFound,
      SessionBusy,
      Turn.TurnNotFound,
      Turn.TurnUnavailable,
      Turn.TurnRestoreRefused,
      ...LINE_ERRORS,
    ],
  })
    .middleware(AdmissionMiddleware)
    .pipe(
      described("Put the files of a session's folder back to before a turn", "user", {
        description:
          "Without yes no file is changed: the answer lists the files that going back would write or remove, and marks those changed outside the session's turns. With yes it goes back. Later turns are undone too. Without executionId the files return to what they were before the last going back. Commits, the branch and the index stay as they are, and so does a file that is not in the saved states, such as one Git ignores. Refused while the session is in a turn, and when another session worked in the folder since.",
        cli: {
          command: "turn restore",
          brief: "Put a session's files back to before a turn",
          about:
            "Put the files of the session's folder back to what they were before a turn; later turns are undone too. Without a turn, return the files to what they were before you went back. It lists the files it would write or remove and asks first; outside a terminal it changes nothing without --yes. Commits, the branch, the index and files Git ignores stay as they are. The agent is not told",
          args: ["sessionId", "executionId"],
          fields: {
            sessionId: SESSION_ID,
            executionId: {
              name: "turn",
              help: "A turn's executionId, from vibest turn ls; without it, return from the last going back",
              integer: true,
            },
            yes: {
              help: "Go back without asking",
              default: false,
            },
          },
          output: "object",
        },
      }),
    ),
)

export type SessionEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const SessionGroup = endpoints
  .annotate(HttpApi.PayloadParseOptions, { onExcessProperty: "error" })
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "session",
      description: "Agent sessions: start, list, read, message, interrupt, stop, hand off, archive, link",
    }),
  )
