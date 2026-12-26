import { Schema, SchemaTransformation } from "effect"

import { Id as EnvironmentId } from "./environment-id.ts"
import {
  Event,
  ExecutionFailure,
  ExecutionObservation,
  PositiveInt,
  Actor,
  HistoricalActor,
  StoredActor,
} from "./event.ts"
import { RequestId } from "./id.ts"
import { Routing, StoredRouting } from "./plugin.ts"
import { Id as SessionId, Ref } from "./session-id.ts"
import { Attachments, Delivery } from "./session.ts"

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

export const RemoteRunInput = Schema.Struct({
  agent: Schema.optional(Schema.String),
  title: Schema.String,
  harness: Schema.optional(Schema.String),
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  runtime: Schema.optional(Schema.String),
  start: SessionStart,
  prompt: Schema.String,
  files: Attachments,
  requestId: RequestId,
}).annotate({ identifier: "SessionRemoteRunInput" })

export type RemoteRunInput = typeof RemoteRunInput.Type

const options = { durable: { aggregate: "sessionId", version: 1 } } as const

const next = { durable: { aggregate: "sessionId", version: 2 } } as const

const third = { durable: { aggregate: "sessionId", version: 3 } } as const

const fourth = { durable: { aggregate: "sessionId", version: 4 } } as const
const edge = { sessionId: SessionId, from: Ref, to: Ref, actor: optional(Actor) }

const OriginFields = Schema.Struct({
  machineId: Text,
  projectId: Text,
  sessionId: optional(Text),
})

const created = {
  ...Base,
  projectId: Text,
  agent: Text,
  title: Text,
  directory: Schema.String,
  parentSessionId: optional(Text),
  origin: optional(OriginFields),
  messageId: optional(PositiveInt),
  harness: Schema.String,
  provider: optional(Text),
  model: optional(Text),
  runtime: Schema.String,
  routing: optional(Routing),
}

export const HistoricalCreated = Event.durable({
  type: "session.created",
  ...third,
  schema: created,
  previous: [
    {
      version: 1,
      schema: Schema.Struct({
        ...created,
        origin: optional(
          OriginFields.pipe(Schema.encodeKeys({ machineId: "remote", projectId: "project", sessionId: "session" })),
        ),
        routing: optional(StoredRouting),
      }).pipe(Schema.encodeKeys({ projectId: "project", title: "name", parentSessionId: "parent" })),
    },
    {
      version: 2,
      schema: Schema.Struct({
        ...created,
        origin: optional(OriginFields.pipe(Schema.encodeKeys({ machineId: "remoteId" }))),
        routing: optional(StoredRouting),
      }).pipe(Schema.encodeKeys({ projectId: "project", title: "name", parentSessionId: "parent" })),
    },
  ],
})

export const Created = Event.durable({
  type: "session.created",
  ...fourth,
  schema: {
    ...created,
    origin: optional(Schema.Struct({ environmentId: EnvironmentId, projectId: Text, sessionId: optional(SessionId) })),
  },
})

export type Created = Event.Payload<typeof Created>

const renamed = { ...Base, title: Text }

export const Renamed = Event.durable({
  type: "session.renamed",
  ...next,
  schema: renamed,
  previous: [{ version: 1, schema: Schema.Struct(renamed).pipe(Schema.encodeKeys({ title: "name" })) }],
})

export type Renamed = Event.Payload<typeof Renamed>

export const Seen = Event.durable({ type: "session.seen", ...options, schema: Base })

export type Seen = Event.Payload<typeof Seen>

const directoryChanged = { ...Base, directory: Text }

export const DirectoryChanged = Event.durable({
  type: "session.directory.changed",
  ...next,
  schema: directoryChanged,
  previous: [{ version: 1, type: "session.directory_changed", schema: Schema.Struct(directoryChanged) }],
})

export type DirectoryChanged = Event.Payload<typeof DirectoryChanged>

const archived = {
  ...Base,
  actor: optional(HistoricalActor),
}

export const HistoricalArchived = Event.durable({
  type: "session.archived",
  ...next,
  schema: archived,
  previous: [{ version: 1, schema: Schema.Struct({ ...archived, actor: optional(StoredActor) }) }],
})

export const Archived = Event.durable({
  type: "session.archived",
  ...third,
  schema: { ...Base, actor: optional(Actor) },
})

export type Archived = Event.Payload<typeof Archived>

const linked = {
  ...Base,
  toSessionId: Text,
  toMachineId: optional(Text),
  actor: optional(HistoricalActor),
}

export const HistoricalLinked = Event.durable({
  type: "session.linked",
  ...third,
  schema: linked,
  data: Schema.Struct(linked),
  previous: [
    {
      version: 1,
      schema: Schema.Struct({ ...linked, actor: optional(StoredActor) }).pipe(
        Schema.encodeKeys({ toSessionId: "to", toMachineId: "remote" }),
      ),
    },
    { version: 2, schema: Schema.Struct(linked).pipe(Schema.encodeKeys({ toSessionId: "to", toMachineId: "remote" })) },
  ],
})

export const Linked = Event.durable({ type: "session.linked", ...fourth, schema: edge })

export type Linked = Event.Payload<typeof Linked>

const unlinked = {
  ...Base,
  toSessionId: Text,
  toMachineId: optional(Text),
  actor: optional(HistoricalActor),
}

export const HistoricalUnlinked = Event.durable({
  type: "session.unlinked",
  ...third,
  schema: unlinked,
  data: Schema.Struct(unlinked),
  previous: [
    {
      version: 1,
      schema: Schema.Struct({ ...unlinked, actor: optional(StoredActor) }).pipe(
        Schema.encodeKeys({ toSessionId: "to", toMachineId: "remote" }),
      ),
    },
    {
      version: 2,
      schema: Schema.Struct(unlinked).pipe(Schema.encodeKeys({ toSessionId: "to", toMachineId: "remote" })),
    },
  ],
})

export const Unlinked = Event.durable({ type: "session.unlinked", ...fourth, schema: edge })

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

export const ExecutionCompleted = Event.durable({
  type: "session.execution.completed",
  ...options,
  schema: {
    ...Base,
    executionId: PositiveInt,
    reply: optional(Schema.String),
  },
})

export type ExecutionCompleted = Event.Payload<typeof ExecutionCompleted>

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
  actor: optional(HistoricalActor),
}

export const HistoricalExecutionInterrupted = Event.durable({
  type: "session.execution.interrupted",
  ...next,
  schema: executionInterrupted,
  previous: [{ version: 1, schema: Schema.Struct({ ...executionInterrupted, actor: optional(StoredActor) }) }],
})

export const ExecutionInterrupted = Event.durable({
  type: "session.execution.interrupted",
  ...third,
  schema: { ...executionInterrupted, actor: optional(Actor) },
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

const executionInputTyped = { ...Base, executionId: PositiveInt, typed: Text }

export const ExecutionInputTyped = Event.durable({
  type: "session.execution.input.typed",
  ...next,
  schema: executionInputTyped,
  previous: [{ version: 1, type: "session.execution.input", schema: Schema.Struct(executionInputTyped) }],
})

export type ExecutionInputTyped = Event.Payload<typeof ExecutionInputTyped>

const enqueuedCommon = {
  ...Base,
  messageId: PositiveInt,
  sender: HistoricalActor,
  senderExecutionId: optional(PositiveInt),
  requestId: optional(Text),
  transferId: optional(Text),
  aboutSessionId: optional(Text),
}

const inboxEnqueued = { ...enqueuedCommon, text: Schema.String, delivery: Delivery }

const storedEnqueued = (sender: typeof HistoricalActor | typeof StoredActor) =>
  Schema.Struct({ ...enqueuedCommon, sender, content: Schema.String, steer: optional(Schema.Literal(true)) }).pipe(
    Schema.decodeTo(
      Schema.Struct(inboxEnqueued),
      SchemaTransformation.transform({
        decode: ({ content, steer, ...rest }) => ({
          ...rest,
          text: content,
          delivery: steer === true ? ("steer" as const) : ("queue" as const),
        }),
        encode: ({ text, delivery, ...rest }) => ({
          ...rest,
          content: text,
          ...(delivery === "steer" && { steer: true as const }),
        }),
      }),
    ),
  )

export const HistoricalInboxEnqueued = Event.durable({
  type: "session.inbox.enqueued",
  ...third,
  schema: inboxEnqueued,
  previous: [
    { version: 1, schema: storedEnqueued(StoredActor) },
    { version: 2, schema: storedEnqueued(HistoricalActor) },
  ],
})

export const InboxEnqueued = Event.durable({
  type: "session.inbox.enqueued",
  ...fourth,
  schema: {
    ...inboxEnqueued,
    sourceEnvironmentId: EnvironmentId,
    runProjectId: optional(Text),
    sender: Actor,
    requestId: optional(RequestId),
  },
})

export type InboxEnqueued = Event.Payload<typeof InboxEnqueued>

const inboxDeliveryStarted = { ...Base, messageId: PositiveInt, executionId: optional(PositiveInt) }

export const InboxDeliveryStarted = Event.durable({
  type: "session.inbox.delivery.started",
  ...next,
  schema: inboxDeliveryStarted,
  previous: [
    {
      version: 1,
      type: "session.inbox.delivering",
      schema: Schema.Struct(inboxDeliveryStarted).pipe(Schema.encodeKeys({ executionId: "execution" })),
    },
  ],
})

export type InboxDeliveryStarted = Event.Payload<typeof InboxDeliveryStarted>

export const InboxDeliveryReturned = Event.durable({
  type: "session.inbox.delivery.returned",
  ...options,
  schema: { ...Base, messageId: PositiveInt },
})

export type InboxDeliveryReturned = Event.Payload<typeof InboxDeliveryReturned>

export const InboxDeliveryChanged = Event.durable({
  type: "session.inbox.delivery.changed",
  ...options,
  schema: { ...Base, messageId: PositiveInt, delivery: Delivery },
})

export type InboxDeliveryChanged = Event.Payload<typeof InboxDeliveryChanged>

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

const handedOff = {
  ...Base,
  harness: Text,
  provider: optional(Text),
  model: optional(Text),
  runtime: Schema.String,
  routing: optional(Routing),
  processId: optional(PositiveInt),
  actor: HistoricalActor,
}

export const HistoricalHandedOff = Event.durable({
  type: "session.handoff.done",
  ...third,
  schema: handedOff,
  previous: [
    {
      version: 1,
      type: "session.handoff",
      schema: Schema.Struct({ ...handedOff, actor: StoredActor, routing: optional(StoredRouting) }).pipe(
        Schema.encodeKeys({ processId: "process" }),
      ),
    },
    {
      version: 2,
      type: "session.handoff",
      schema: Schema.Struct({ ...handedOff, routing: optional(StoredRouting) }).pipe(
        Schema.encodeKeys({ processId: "process" }),
      ),
    },
  ],
})

export const HandedOff = Event.durable({
  type: "session.handoff.done",
  ...fourth,
  schema: { ...handedOff, actor: Actor },
})

export type HandedOff = Event.Payload<typeof HandedOff>

export const Historical = Event.inventory(
  HistoricalCreated,
  HistoricalArchived,
  HistoricalLinked,
  HistoricalUnlinked,
  HistoricalExecutionInterrupted,
  HistoricalHandedOff,
  HistoricalInboxEnqueued,
)

export const Public = Event.inventory(
  Event.omit(Created, ["origin", "messageId", "runtime", "routing"]),
  Event.omit(HandedOff, ["runtime", "processId", "routing"]),
  Renamed,
  DirectoryChanged,
  Archived,
  Linked,
  Unlinked,
  Event.omit(ExecutionStarted, ["processId"]),
  ExecutionCompleted,
  ExecutionFailed,
  ExecutionInterrupted,
  ExecutionUnresolved,
  Event.omit(InboxEnqueued, ["senderExecutionId", "transferId", "runProjectId"]),
  InboxDeliveryChanged,
  InboxDelivered,
  InboxFailed,
  InboxDropped,
)

export const Durable = Event.inventory(
  Created,
  HandedOff,
  Renamed,
  Seen,
  DirectoryChanged,
  Archived,
  Linked,
  Unlinked,
  ExecutionAllocated,
  ExecutionStarted,
  ExecutionCompleted,
  ExecutionFailed,
  ExecutionInterrupted,
  ExecutionUnresolved,
  ExecutionInputTyped,
  InboxEnqueued,
  InboxDeliveryStarted,
  InboxDeliveryReturned,
  InboxDeliveryChanged,
  InboxDelivered,
  InboxFailed,
  InboxDropped,
)
