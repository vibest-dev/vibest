import { Schema } from "effect"

import { Event, ExecutionFailure, ExecutionObservation, PositiveInt, Actor, StoredActor } from "./event.ts"
import { Routing } from "./plugin.ts"

export * as SessionEvent from "./session-event.ts"

const Text = Schema.NonEmptyString
const optional = <S extends Schema.Top>(schema: S) => Schema.optionalKey(schema)

const Base = { sessionId: Text }

export const SessionStart = Schema.Struct({
  projectId: optional(Text),
  repository: optional(Text),
  identity: optional(Text),
  commit: optional(Text),
  repositories: optional(
    Schema.Array(Schema.Struct({ folder: Text, repository: Text, identity: optional(Text), commit: Text })),
  ),
})

export type SessionStart = typeof SessionStart.Type

const options = { durable: { aggregate: "sessionId", version: 1 } } as const

const next = { durable: { aggregate: "sessionId", version: 2 } } as const

const Origin = Schema.Struct({ remoteId: Text, projectId: Text, sessionId: optional(Text) })

const created = {
  ...Base,
  project: Text,
  agent: Text,
  name: Text,
  directory: Schema.String,
  parent: optional(Text),
  origin: optional(Origin),
  messageId: optional(PositiveInt),
  harness: Schema.String,
  provider: optional(Text),
  model: optional(Text),
  runtime: Schema.String,
  routing: optional(Routing),
}

export const Created = Event.durable({
  type: "session.created",
  ...next,
  schema: created,
  previous: [
    {
      version: 1,
      schema: Schema.Struct({
        ...created,
        origin: optional(
          Origin.pipe(Schema.encodeKeys({ remoteId: "remote", projectId: "project", sessionId: "session" })),
        ),
      }),
    },
  ],
})

export type Created = Event.Payload<typeof Created>

export const Renamed = Event.durable({
  type: "session.renamed",
  ...options,
  schema: {
    ...Base,
    name: Text,
  },
})

export type Renamed = Event.Payload<typeof Renamed>

export const DirectoryChanged = Event.durable({
  type: "session.directory_changed",
  ...options,
  schema: {
    ...Base,
    directory: Text,
  },
})

export type DirectoryChanged = Event.Payload<typeof DirectoryChanged>

const archived = {
  ...Base,
  actor: optional(Actor),
}

export const Archived = Event.durable({
  type: "session.archived",
  ...next,
  schema: archived,
  previous: [{ version: 1, schema: Schema.Struct({ ...archived, actor: optional(StoredActor) }) }],
})

export type Archived = Event.Payload<typeof Archived>

const linked = {
  ...Base,
  to: Text,
  remote: optional(Text),
  actor: optional(Actor),
}

export const Linked = Event.durable({
  type: "session.linked",
  ...next,
  schema: linked,
  previous: [{ version: 1, schema: Schema.Struct({ ...linked, actor: optional(StoredActor) }) }],
})

export type Linked = Event.Payload<typeof Linked>

const unlinked = {
  ...Base,
  to: Text,
  remote: optional(Text),
  actor: optional(Actor),
}

export const Unlinked = Event.durable({
  type: "session.unlinked",
  ...next,
  schema: unlinked,
  previous: [{ version: 1, schema: Schema.Struct({ ...unlinked, actor: optional(StoredActor) }) }],
})

export type Unlinked = Event.Payload<typeof Unlinked>

export const ExecutionAllocated = Event.durable({
  type: "session.execution.allocated",
  ...options,
  schema: {
    ...Base,
    executionId: PositiveInt,
    processId: optional(PositiveInt),
    typed: optional(Text),
  },
})

export type ExecutionAllocated = Event.Payload<typeof ExecutionAllocated>

export const ExecutionStarted = Event.durable({
  type: "session.execution.started",
  ...options,
  schema: {
    ...Base,
    executionId: PositiveInt,
    processId: optional(PositiveInt),
  },
})

export type ExecutionStarted = Event.Payload<typeof ExecutionStarted>

export const ExecutionSucceeded = Event.durable({
  type: "session.execution.succeeded",
  ...options,
  schema: {
    ...Base,
    executionId: PositiveInt,
    reply: optional(Schema.String),
  },
})

export type ExecutionSucceeded = Event.Payload<typeof ExecutionSucceeded>

export const ExecutionFailed = Event.durable({
  type: "session.execution.failed",
  ...options,
  schema: {
    ...Base,
    executionId: PositiveInt,
    failure: ExecutionFailure,
    reply: optional(Schema.String),
  },
})

export type ExecutionFailed = Event.Payload<typeof ExecutionFailed>

const executionInterrupted = {
  ...Base,
  executionId: PositiveInt,
  reason: optional(Text),
  reply: optional(Schema.String),
  actor: optional(Actor),
}

export const ExecutionInterrupted = Event.durable({
  type: "session.execution.interrupted",
  ...next,
  schema: executionInterrupted,
  previous: [{ version: 1, schema: Schema.Struct({ ...executionInterrupted, actor: optional(StoredActor) }) }],
})

export type ExecutionInterrupted = Event.Payload<typeof ExecutionInterrupted>

export const ExecutionUnresolved = Event.durable({
  type: "session.execution.unresolved",
  ...options,
  schema: {
    ...Base,
    executionId: PositiveInt,
    observation: ExecutionObservation,
    failure: optional(ExecutionFailure),
    reply: optional(Schema.String),
  },
})

export type ExecutionUnresolved = Event.Payload<typeof ExecutionUnresolved>

export const ExecutionInput = Event.durable({
  type: "session.execution.input",
  ...options,
  schema: {
    ...Base,
    executionId: PositiveInt,
    typed: Text,
  },
})

export type ExecutionInput = Event.Payload<typeof ExecutionInput>

const inboxEnqueued = {
  ...Base,
  messageId: PositiveInt,
  sender: Actor,
  content: Schema.String,
  senderExecutionId: optional(PositiveInt),
  requestId: optional(Text),
  transferId: optional(Text),
  aboutSessionId: optional(Text),
  steer: optional(Schema.Literal(true)),
}

export const InboxEnqueued = Event.durable({
  type: "session.inbox.enqueued",
  ...next,
  schema: inboxEnqueued,
  previous: [{ version: 1, schema: Schema.Struct({ ...inboxEnqueued, sender: StoredActor }) }],
})

export type InboxEnqueued = Event.Payload<typeof InboxEnqueued>

export const InboxDelivering = Event.durable({
  type: "session.inbox.delivering",
  ...options,
  schema: {
    ...Base,
    messageId: PositiveInt,
    execution: optional(PositiveInt),
  },
})

export type InboxDelivering = Event.Payload<typeof InboxDelivering>

export const InboxDelivered = Event.durable({
  type: "session.inbox.delivered",
  ...options,
  schema: {
    ...Base,
    messageId: PositiveInt,
    recipientExecutionId: PositiveInt,
  },
})

export type InboxDelivered = Event.Payload<typeof InboxDelivered>

export const InboxFailed = Event.durable({
  type: "session.inbox.failed",
  ...options,
  schema: {
    ...Base,
    messageId: PositiveInt,
    reason: Text,
  },
})

export type InboxFailed = Event.Payload<typeof InboxFailed>

export const InboxDropped = Event.durable({
  type: "session.inbox.dropped",
  ...options,
  schema: {
    ...Base,
    messageId: PositiveInt,
    reason: Text,
  },
})

export type InboxDropped = Event.Payload<typeof InboxDropped>

const handoff = {
  ...Base,
  harness: Text,
  provider: optional(Text),
  model: optional(Text),
  runtime: Schema.String,
  routing: optional(Routing),
  process: optional(PositiveInt),
  actor: Actor,
}

export const Handoff = Event.durable({
  type: "session.handoff",
  ...next,
  schema: handoff,
  previous: [{ version: 1, schema: Schema.Struct({ ...handoff, actor: StoredActor }) }],
})

export type Handoff = Event.Payload<typeof Handoff>

export const Public = Event.inventory(
  Created,
  Handoff,
  Renamed,
  DirectoryChanged,
  Archived,
  Linked,
  Unlinked,
  ExecutionAllocated,
  ExecutionStarted,
  ExecutionSucceeded,
  ExecutionFailed,
  ExecutionInterrupted,
  ExecutionUnresolved,
  ExecutionInput,
  InboxEnqueued,
  InboxDelivered,
  InboxFailed,
  InboxDropped,
)

export const Internal = Event.inventory(InboxDelivering)
