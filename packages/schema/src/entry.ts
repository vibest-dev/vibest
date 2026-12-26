import { Schema } from "effect"

import { ProjectId } from "./id.ts"
import { Id as SessionId } from "./session-id.ts"
import { PersonsFiles } from "./session.ts"
import { TerminalTarget } from "./terminal.ts"

export * as Entry from "./entry.ts"

export const HarnessSession = Schema.Literals(["continue", "new", "move"]).annotate({
  identifier: "EntryHarnessSession",
  description:
    "Without sessionId, new (the default) starts a new root session and continue reopens the root session a person last opened in a terminal; with sessionId, that session is reopened. Both refuse when it runs in another terminal; move reopens it and moves it here from the terminal it runs in. A reopened session that changes its harness hands its task, messages and replies so far to the new one",
})

export type HarnessSession = typeof HarnessSession.Type

export const LaunchInput = Schema.Struct({
  sessionId: Schema.optional(Schema.String),
  harnessSession: Schema.optional(HarnessSession),
  harness: Schema.optional(Schema.String),
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  agent: Schema.optional(Schema.String),
  focus: Schema.optional(Schema.Boolean),
  callerEnv: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  runtimeSessionId: Schema.optional(Schema.String),
  runtime: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String).annotate({
    description:
      "The name of a new session; without it vibest takes the first words of the prompt, or its folder. A reopened one keeps its name",
  }),
  prompt: Schema.optional(Schema.String).annotate({
    description:
      "The person's text after -- on bare vibest: the first prompt of a new session, or a message queued to a reopened one",
  }),
  files: PersonsFiles,
}).annotate({ identifier: "EntryLaunchInput" })

export type LaunchInput = typeof LaunchInput.Type

export const Launched = Schema.Struct({
  sessionId: SessionId,
  projectId: ProjectId,
  runtime: Schema.String,
  terminal: TerminalTarget,
  location: Schema.String,
  attach: Schema.NullOr(Schema.Array(Schema.String)),
  routingSummary: Schema.optional(Schema.String),
}).annotate({ identifier: "EntryLaunched" })

export type Launched = typeof Launched.Type

export const AttachInput = Schema.Struct({
  callerEnv: Schema.Record(Schema.String, Schema.String),
  runtime: Schema.optional(Schema.String),
  sessionId: Schema.optional(Schema.String),
  harnessSession: Schema.optional(HarnessSession),
  detach: Schema.optional(Schema.Boolean),
  agent: Schema.optional(Schema.String),
}).annotate({ identifier: "EntryAttachInput" })

export type AttachInput = typeof AttachInput.Type

export const Attached = Schema.Struct({
  projectId: ProjectId,
  directory: Schema.String,
  place: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("terminal"),
      runtime: Schema.String,
      terminal: TerminalTarget,
    }),
    Schema.Struct({
      type: Schema.Literal("launch"),
      runtime: Schema.String,
    }),
  ]),
  running: Schema.NullOr(
    Schema.Struct({
      sessionId: SessionId,
      harness: Schema.String,
      location: Schema.String,
      runtime: Schema.String,
      terminal: TerminalTarget,
    }),
  ),
}).annotate({ identifier: "EntryAttached" })

export type Attached = typeof Attached.Type

export const ClaimInput = Schema.Struct({
  sessionId: Schema.optional(Schema.String),
  harness: Schema.optional(Schema.String),
  agent: Schema.optional(Schema.String),
  harnessSession: Schema.optional(HarnessSession),
  terminal: TerminalTarget,
  runtime: Schema.optional(Schema.String),
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  pid: Schema.optional(Schema.Number),
  prompt: Schema.optional(Schema.String).annotate({
    description:
      "The person's text after -- on bare vibest: the first prompt of a new session, or a message queued to a reopened one",
  }),
}).annotate({ identifier: "EntryClaimInput" })

export type ClaimInput = typeof ClaimInput.Type

export const Claimed = Schema.Struct({
  sessionId: SessionId,
  directory: Schema.String,
  harnessSessionId: Schema.NullOr(Schema.String),
  projectId: ProjectId,
  runtime: Schema.optional(Schema.String),
  routingSummary: Schema.optional(Schema.String),
  command: Schema.Struct({
    file: Schema.String,
    args: Schema.Array(Schema.String),
    env: Schema.Record(Schema.String, Schema.String),
  }),
}).annotate({ identifier: "EntryClaimed" })

export type Claimed = typeof Claimed.Type
